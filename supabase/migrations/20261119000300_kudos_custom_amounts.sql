-- Kudos: gift cards for any amount in a range, and questions a custom prize asks when it's
-- redeemed (a size, a colour). Repo file only: apply it by hand on staging when Avi says so (see
-- the README), after 20261119000200_kudos_cancel_redemption.sql. Additive and safe to run more than
-- once; existing prizes keep their fixed amounts and no rows are changed.
--
--   1. prizes.amount_mode: 'fixed' (the amounts an admin listed, as before) or 'any' (the redeemer
--      types an amount between amount_min_cents and amount_max_cents, bought as the prize's
--      tremendous_product_id). prizes.questions: up to 3 questions asked at redeem time.
--   2. redemptions.currency (USD for gift cards) and redemptions.answers (what they answered).
--   3. save_prize(): same signature, also saves the new prize columns (left out = kept).
--   4. kudos_request_redemption(): the checkout (web and Slack) in one function. It does what
--      request_redemption_once() did (one checkout key, one redemption; person lock; stock; hold),
--      plus: an amount for an any-amount gift card, checked against the prize's range (2 decimals
--      at most) and priced on the server as ceil(amount / settings.dollars_per_point) whole points
--      (what the client says it costs is never used); and the answers to the prize's questions.
--      A cancelled or declined request doesn't count for the one-minute duplicate check.
--   5. points_config() also returns dollars_per_point (the point value prices any-amount gift
--      cards, and the shop shows "from N points"; it's not sensitive). Same access rule and grants.

-- ---------------------------------------------------------------------------
-- Prizes: any amount, and redeem-time questions
-- ---------------------------------------------------------------------------

alter table public.prizes
  add column if not exists amount_mode text not null default 'fixed',
  add column if not exists amount_min_cents integer,
  add column if not exists amount_max_cents integer,
  add column if not exists tremendous_product_id text
    check (tremendous_product_id is null or tremendous_product_id ~ '^[A-Z0-9]{4,20}$'),
  add column if not exists questions jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'prizes_amount_mode_check' and conrelid = 'public.prizes'::regclass
  ) then
    alter table public.prizes
      add constraint prizes_amount_mode_check check (
        amount_mode = 'fixed'
        or (
          amount_mode = 'any'
          and type = 'gift_card'
          and amount_min_cents between 1 and 100000000
          and amount_max_cents between amount_min_cents and 100000000
        )
      );
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'prizes_questions_check' and conrelid = 'public.prizes'::regclass
  ) then
    alter table public.prizes
      add constraint prizes_questions_check check (
        jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 3
      );
  end if;
end
$$;

comment on column public.prizes.amount_mode is
  'Gift cards: fixed = the listed amounts (prize_denominations); any = the redeemer types an amount between amount_min_cents and amount_max_cents.';
comment on column public.prizes.tremendous_product_id is
  'Any-amount gift cards: the Tremendous product every amount is bought as.';
comment on column public.prizes.questions is
  'Asked when it is redeemed: [{"label": "Size", "choices": ["S", "M"], "required": true}] (choices empty = free text).';

-- ---------------------------------------------------------------------------
-- Redemptions: currency and answers
-- ---------------------------------------------------------------------------

alter table public.redemptions
  add column if not exists currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  add column if not exists answers jsonb check (answers is null or jsonb_typeof(answers) = 'array');

comment on column public.redemptions.currency is 'Gift cards: the currency of value_cents (USD).';
comment on column public.redemptions.answers is 'Answers to the prize''s questions: [{"label": "Size", "value": "M"}].';

-- ---------------------------------------------------------------------------
-- save_prize(): the new prize columns too (same signature and grants)
-- ---------------------------------------------------------------------------

create or replace function public.save_prize(p_prize_id uuid, p_is_new boolean, p_plan jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  p jsonb := p_plan -> 'prize';
  d jsonb := coalesce(p_plan -> 'denominations', '{}'::jsonb);
  v jsonb := coalesce(p_plan -> 'variants', '{}'::jsonb);
  first_image integer;
begin
  if p_prize_id is null or p is null then
    raise exception 'A prize and its id are required';
  end if;

  if p_is_new then
    insert into public.prizes (
      id, type, category, name, description, brand, point_cost, stock, is_published, sort_order,
      amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id, questions
    )
    values (
      p_prize_id, p ->> 'type', p ->> 'category', p ->> 'name', coalesce(p ->> 'description', ''), p ->> 'brand',
      (p ->> 'point_cost')::integer, (p ->> 'stock')::integer, coalesce((p ->> 'is_published')::boolean, false),
      coalesce((p ->> 'sort_order')::integer, 0),
      coalesce(p ->> 'amount_mode', 'fixed'), (p ->> 'amount_min_cents')::integer, (p ->> 'amount_max_cents')::integer,
      p ->> 'tremendous_product_id', coalesce(p -> 'questions', '[]'::jsonb)
    );
  else
    update public.prizes z set
      type = p ->> 'type',
      category = p ->> 'category',
      name = p ->> 'name',
      description = coalesce(p ->> 'description', ''),
      brand = p ->> 'brand',
      point_cost = (p ->> 'point_cost')::integer,
      stock = case when p ? 'stock' then (p ->> 'stock')::integer else z.stock end,
      is_published = coalesce((p ->> 'is_published')::boolean, false),
      sort_order = coalesce((p ->> 'sort_order')::integer, 0),
      amount_mode = case when p ? 'amount_mode' then p ->> 'amount_mode' else z.amount_mode end,
      amount_min_cents = case when p ? 'amount_min_cents' then (p ->> 'amount_min_cents')::integer else z.amount_min_cents end,
      amount_max_cents = case when p ? 'amount_max_cents' then (p ->> 'amount_max_cents')::integer else z.amount_max_cents end,
      tremendous_product_id = case when p ? 'tremendous_product_id' then p ->> 'tremendous_product_id' else z.tremendous_product_id end,
      questions = case when p ? 'questions' then coalesce(p -> 'questions', '[]'::jsonb) else z.questions end
    where z.id = p_prize_id;
    if not found then
      raise exception 'That prize doesn''t exist anymore';
    end if;
  end if;

  -- Gift-card amounts.
  update public.prize_denominations x set
    point_cost = (u ->> 'point_cost')::integer,
    is_active = (u ->> 'is_active')::boolean,
    sort_order = (u ->> 'sort_order')::integer,
    tremendous_product_id = case when u ? 'tremendous_product_id' then u ->> 'tremendous_product_id' else x.tremendous_product_id end
  from jsonb_array_elements(coalesce(d -> 'update', '[]'::jsonb)) u
  where x.id = (u ->> 'id')::uuid and x.prize_id = p_prize_id;
  insert into public.prize_denominations (prize_id, value_cents, point_cost, is_active, sort_order, tremendous_product_id)
  select p_prize_id, (i ->> 'value_cents')::integer, (i ->> 'point_cost')::integer, (i ->> 'is_active')::boolean,
         (i ->> 'sort_order')::integer, i ->> 'tremendous_product_id'
  from jsonb_array_elements(coalesce(d -> 'insert', '[]'::jsonb)) i;
  update public.prize_denominations x set is_active = false
  where x.prize_id = p_prize_id
    and x.id in (select (e #>> '{}')::uuid from jsonb_array_elements(coalesce(d -> 'deactivate', '[]'::jsonb)) e);

  -- Apparel sizes and colors (the size and color are the row's key and never change).
  update public.prize_variants x set
    is_active = (u ->> 'is_active')::boolean,
    sort_order = (u ->> 'sort_order')::integer,
    stock = case when u ? 'stock' then (u ->> 'stock')::integer else x.stock end
  from jsonb_array_elements(coalesce(v -> 'update', '[]'::jsonb)) u
  where x.id = (u ->> 'id')::uuid and x.prize_id = p_prize_id;
  insert into public.prize_variants (prize_id, size, color, stock, is_active, sort_order)
  select p_prize_id, btrim(i ->> 'size'), btrim(i ->> 'color'), (i ->> 'stock')::integer, (i ->> 'is_active')::boolean,
         (i ->> 'sort_order')::integer
  from jsonb_array_elements(coalesce(v -> 'insert', '[]'::jsonb)) i;
  update public.prize_variants x set is_active = false
  where x.prize_id = p_prize_id
    and x.id in (select (e #>> '{}')::uuid from jsonb_array_elements(coalesce(v -> 'deactivate', '[]'::jsonb)) e);

  -- New photos, after the ones it already has.
  select count(*)::integer into first_image from public.prize_images g where g.prize_id = p_prize_id;
  insert into public.prize_images (prize_id, storage_path, url, alt, sort_order)
  select p_prize_id, i ->> 'storage_path', i ->> 'url', coalesce(i ->> 'alt', ''), first_image + (n - 1)::integer
  from jsonb_array_elements(coalesce(p_plan -> 'images', '[]'::jsonb)) with ordinality as t (i, n);

  return p_prize_id;
end;
$$;

revoke execute on function public.save_prize(uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.save_prize(uuid, boolean, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- The checkout: fixed amounts, any amount, sizes and colours, questions
-- ---------------------------------------------------------------------------

-- {"created": true, "redemption": …} for a new request; {"created": false, …} when this checkout
-- key already made one (a double click, a resubmit, a Slack retry): nothing runs twice.
-- p_amount: dollars, any-amount gift cards only. p_answers: [{"label", "value"}] for the prize's
-- questions. Called by the server only, with the person from the session or a verified Slack user.
create or replace function public.kudos_request_redemption(
  p_person_id uuid,
  p_prize_id uuid,
  p_denomination_id uuid,
  p_variant_id uuid,
  p_shipping jsonb,
  p_request_key text,
  p_amount numeric default null,
  p_answers jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cfg public.settings;
  prize public.prizes;
  denom public.prize_denominations;
  variant public.prize_variants;
  cost integer;
  label text;
  available integer;
  ship jsonb := null;
  reserved boolean := false;
  created public.redemptions;
  v_value_cents integer := null;
  v_product_id text := null;
  v_currency text := null;
  v_answers jsonb := null;
  q jsonb;
  given jsonb;
  answer text;
  choices jsonb;
begin
  if p_request_key is not null and p_request_key !~ '^[A-Za-z0-9-]{16,64}$' then
    raise exception 'This checkout is out of date. Reload it and try again';
  end if;

  select * into cfg from public.settings s where s.id;
  if not cfg.points_enabled then
    raise exception 'Points are turned off, so the prize shop is closed';
  end if;

  -- Lock the requester first: their requests run one at a time (no double spend). "No key
  -- update" so it doesn't block the key-share locks foreign keys take (no deadlocks with gives).
  perform 1 from public.people p
  where p.id = p_person_id and p.is_active and not p.is_bot and not p.is_guest
  for no key update;
  if not found then
    raise exception 'Only active teammates can redeem prizes';
  end if;

  -- The same checkout sent again: give back the redemption it already made. The person lock
  -- above means a repeat waits for the first one and then finds it.
  if p_request_key is not null then
    select * into created from public.redemptions r where r.person_id = p_person_id and r.request_key = p_request_key;
    if found then
      return jsonb_build_object('created', false, 'redemption', to_jsonb(created));
    end if;
  end if;

  select * into prize from public.prizes z where z.id = p_prize_id for update;
  if not found or not prize.is_published or prize.is_archived then
    raise exception 'That prize is not available';
  end if;

  if prize.type = 'gift_card' then
    if p_variant_id is not null then
      raise exception 'Gift cards have amounts, not sizes';
    end if;
    v_currency := 'USD';
    if prize.amount_mode = 'any' then
      if p_denomination_id is not null then
        raise exception 'This gift card takes an amount you type, not one from a list';
      end if;
      if p_amount is null then
        raise exception 'Enter an amount';
      end if;
      if p_amount <= 0 or p_amount <> round(p_amount, 2) then
        raise exception 'Enter an amount in dollars and cents, like 25 or 12.50';
      end if;
      if p_amount * 100 < prize.amount_min_cents or p_amount * 100 > prize.amount_max_cents then
        raise exception 'Enter an amount from $% to $%',
          to_char(prize.amount_min_cents / 100.0, 'FM999999990.00'), to_char(prize.amount_max_cents / 100.0, 'FM999999990.00');
      end if;
      if cfg.dollars_per_point is null or cfg.dollars_per_point <= 0 then
        raise exception 'Gift card amounts need a point value. Ask an admin to set it in Settings';
      end if;
      if prize.tremendous_product_id is null then
        raise exception 'That gift card isn''t set up yet. Ask an admin to pick its gift card';
      end if;
      v_value_cents := (p_amount * 100)::integer;
      -- Whole points, rounded up: a $20 card at $0.10 a point is 200 points; $20.05 is 201.
      cost := ceil(p_amount / cfg.dollars_per_point)::integer;
      v_product_id := prize.tremendous_product_id;
    else
      if p_amount is not null then
        raise exception 'Pick one of the gift card amounts';
      end if;
      select * into denom from public.prize_denominations d
      where d.id = p_denomination_id and d.prize_id = prize.id and d.is_active;
      if not found then
        raise exception 'Pick one of the gift card amounts';
      end if;
      cost := denom.point_cost;
      v_value_cents := denom.value_cents;
      v_product_id := denom.tremendous_product_id;
    end if;
    label := '$' || case when v_value_cents % 100 = 0 then (v_value_cents / 100)::text
                         else to_char(v_value_cents / 100.0, 'FM999999990.00') end;
  elsif prize.type = 'apparel' then
    if p_denomination_id is not null or p_amount is not null then
      raise exception 'Apparel has sizes and colors, not amounts';
    end if;
    -- Reserve one unit. The guard and the stock >= 0 check mean stock can never go negative.
    update public.prize_variants v set stock = v.stock - 1
    where v.id = p_variant_id and v.prize_id = prize.id and v.is_active and v.stock > 0
    returning * into variant;
    if not found then
      if exists (select 1 from public.prize_variants v where v.id = p_variant_id and v.prize_id = prize.id and v.is_active) then
        raise exception 'That size and color is out of stock';
      end if;
      raise exception 'Pick one of the sizes and colors';
    end if;
    reserved := true;
    cost := prize.point_cost;
    label := variant.size || ' · ' || variant.color;
    ship := jsonb_build_object(
      'name', nullif(btrim(p_shipping ->> 'name'), ''),
      'line1', nullif(btrim(p_shipping ->> 'line1'), ''),
      'line2', nullif(btrim(p_shipping ->> 'line2'), ''),
      'city', nullif(btrim(p_shipping ->> 'city'), ''),
      'region', nullif(btrim(p_shipping ->> 'region'), ''),
      'postal_code', nullif(btrim(p_shipping ->> 'postal_code'), ''),
      'country', nullif(btrim(p_shipping ->> 'country'), ''),
      'phone', nullif(btrim(p_shipping ->> 'phone'), '')
    );
    if ship ->> 'name' is null or ship ->> 'line1' is null or ship ->> 'city' is null
       or ship ->> 'postal_code' is null or ship ->> 'country' is null or ship ->> 'phone' is null then
      raise exception 'A shipping address is required for physical items';
    end if;
  else
    if p_denomination_id is not null or p_variant_id is not null or p_amount is not null then
      raise exception 'This prize has no options to pick';
    end if;
    if prize.stock is not null then
      if prize.stock <= 0 then
        raise exception 'That prize is out of stock';
      end if;
      update public.prizes z set stock = z.stock - 1 where z.id = prize.id;
      reserved := true;
    end if;
    cost := prize.point_cost;
    label := null;
  end if;

  -- The prize's questions, in its order. A required one needs an answer; with choices, the answer
  -- must be one of them; free text is up to 200 characters. Answers to anything else are refused.
  if p_answers is not null and jsonb_typeof(p_answers) <> 'array' then
    raise exception 'Answer the questions again';
  end if;
  if p_answers is not null and exists (
    select 1 from jsonb_array_elements(p_answers) as a (v)
    where jsonb_typeof(a.v) <> 'object'
       or not exists (select 1 from jsonb_array_elements(prize.questions) as pq (v) where pq.v ->> 'label' = a.v ->> 'label')
  ) then
    raise exception 'Those answers don''t match this prize''s questions. Reload it and try again';
  end if;
  for q in select t.v from jsonb_array_elements(prize.questions) as t (v) loop
    select a.v into given from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) as a (v) where a.v ->> 'label' = q ->> 'label' limit 1;
    answer := nullif(btrim(coalesce(given ->> 'value', '')), '');
    given := null;
    choices := coalesce(q -> 'choices', '[]'::jsonb);
    if answer is null then
      if coalesce((q ->> 'required')::boolean, false) then
        raise exception 'Answer “%”', q ->> 'label';
      end if;
      continue;
    end if;
    if char_length(answer) > 200 then
      raise exception 'Keep “%” under 200 characters', q ->> 'label';
    end if;
    if jsonb_array_length(choices) > 0 and not exists (select 1 from jsonb_array_elements_text(choices) as c (v) where c.v = answer) then
      raise exception 'Pick one of the choices for “%”', q ->> 'label';
    end if;
    v_answers := coalesce(v_answers, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('label', q ->> 'label', 'value', answer));
  end loop;

  available := public.points_available(p_person_id);
  if available < cost then
    -- Raising rolls back the stock reservation above too.
    raise exception 'Not enough points: % available, % needed', available, cost;
  end if;

  -- The same prize and option (or amount) asked for again within a minute from another checkout
  -- (a second tab): almost always a mistake. Declined and cancelled requests don't count.
  if exists (
    select 1 from public.redemptions r
    where r.person_id = p_person_id
      and r.prize_id = prize.id
      and r.denomination_id is not distinct from p_denomination_id
      and r.variant_id is not distinct from p_variant_id
      and (p_amount is null or r.value_cents is not distinct from v_value_cents)
      and r.status not in ('declined', 'cancelled')
      and r.requested_at > clock_timestamp() - interval '60 seconds'
  ) then
    raise exception 'You asked for this same prize less than a minute ago, so we didn''t place it twice. Check My redemptions';
  end if;

  insert into public.redemptions (
    person_id, prize_id, denomination_id, variant_id, prize_name, option_label, points, stock_reserved, request_key,
    tremendous_product_id, value_cents, currency, answers,
    ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postal_code, ship_country, ship_phone
  ) values (
    p_person_id, prize.id, denom.id, variant.id, prize.name, label, cost, reserved, p_request_key,
    v_product_id, v_value_cents, v_currency, v_answers,
    ship ->> 'name', ship ->> 'line1', ship ->> 'line2', ship ->> 'city', ship ->> 'region',
    ship ->> 'postal_code', ship ->> 'country', ship ->> 'phone'
  )
  returning * into created;

  insert into public.points_ledger (kind, person_id, amount, redemption_id)
  values ('hold', p_person_id, cost, created.id);

  return jsonb_build_object('created', true, 'redemption', to_jsonb(created));
end;
$$;

revoke all on function public.kudos_request_redemption(uuid, uuid, uuid, uuid, jsonb, text, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_request_redemption(uuid, uuid, uuid, uuid, jsonb, text, numeric, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- points_config(): the point value too
-- ---------------------------------------------------------------------------

-- The return columns grow, so the function is recreated (same name, same access rule and
-- grants). Every column the old version returned is still returned, in the same order.
drop function if exists public.points_config();
create function public.points_config()
returns table (
  points_enabled boolean,
  monthly_allowance integer,
  point_options integer[],
  leaderboard_enabled boolean,
  giving_enabled_default boolean,
  allowance_period text,
  allowance_reset_at timestamptz,
  giving_mode text,
  dollars_per_point numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.points_enabled, s.monthly_allowance, s.point_options, s.leaderboard_enabled,
         s.giving_enabled_default, s.allowance_period, s.allowance_reset_at, s.giving_mode,
         s.dollars_per_point
  from public.settings s
  where s.id
    and (
      -- The Slack integration and server code (the role PostgREST switched to, or its JWT claim).
      current_setting('role', true) = 'service_role'
      or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
      or public.is_member()
    )
$$;

revoke execute on function public.points_config() from public, anon;
grant execute on function public.points_config() to authenticated, service_role;
