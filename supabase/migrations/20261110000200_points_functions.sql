-- Kudos Phase 2: the only ways points, redemptions and stock change. Each function runs in a
-- single transaction and is executable by the service role only (the app calls them
-- server-side after checking the caller: a verified Slack request, a signed-in member, or an
-- admin). The same rules live in src/lib/points for the web app, tests and demo mode.
--
-- Concurrency: every function locks the person row it charges (`for update`) before reading
-- the ledger, so two requests at once for the same person run one after the other and can
-- never both spend the same points. Stock is reserved with a guarded update (`stock > 0`) and
-- the column has a `stock >= 0` check, so it can't go negative.

-- ---------------------------------------------------------------------------
-- Ledger math (mirrors src/lib/points/math.ts)
-- ---------------------------------------------------------------------------

-- When the calendar month containing p_at starts in p_timezone (allowances reset on the 1st).
create or replace function public.points_month_start(p_at timestamptz, p_timezone text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select date_trunc('month', p_at at time zone coalesce(nullif(p_timezone, ''), 'Asia/Hebron'))
    at time zone coalesce(nullif(p_timezone, ''), 'Asia/Hebron')
$$;

-- Earned points a person can still spend: gives + adjustments - holds + releases.
-- (A spend finalizes a hold, so it doesn't change what's available.)
create or replace function public.points_available(p_person_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(
    case l.kind
      when 'give' then l.amount
      when 'adjust' then l.amount
      when 'hold' then -l.amount
      when 'release' then l.amount
      else 0
    end), 0)::integer
  from public.points_ledger l
  where l.person_id = p_person_id
$$;

-- Points a giver has handed out since p_from (their allowance used this month).
create or replace function public.points_given_since(p_giver_id uuid, p_from timestamptz)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(l.amount), 0)::integer
  from public.points_ledger l
  where l.kind = 'give' and l.giver_id = p_giver_id and l.created_at >= p_from
$$;

-- ---------------------------------------------------------------------------
-- Give kudos with points
-- ---------------------------------------------------------------------------

-- Saves the kudos, its recipients and one `give` entry per recipient with points, or nothing.
-- p_points[i] is the amount for p_recipient_ids[i] (0 = kudos only).
create or replace function public.create_kudos_with_points(
  p_giver_id uuid,
  p_recipient_ids uuid[],
  p_points integer[],
  p_value_id uuid,
  p_message text,
  p_source text,
  p_context_permalink text,
  p_timezone text
)
returns public.kudos
language plpgsql
security invoker
set search_path = ''
as $$
declare
  cfg public.settings;
  created public.kudos;
  total integer;
  used integer;
begin
  if coalesce(array_length(p_recipient_ids, 1), 0) = 0 then
    raise exception 'A kudos needs at least one recipient';
  end if;
  if coalesce(array_length(p_points, 1), 0) <> array_length(p_recipient_ids, 1) then
    raise exception 'Give a points amount for each recipient';
  end if;
  if p_giver_id = any (p_recipient_ids) then
    raise exception 'You cannot give kudos or points to yourself';
  end if;
  if (select count(distinct r) from unnest(p_recipient_ids) r) <> array_length(p_recipient_ids, 1) then
    raise exception 'Each recipient can only be listed once';
  end if;
  if exists (select 1 from unnest(p_points) a where a is null or a < 0) then
    raise exception 'Points cannot be negative';
  end if;
  total := (select coalesce(sum(a), 0) from unnest(p_points) a);

  select * into cfg from public.settings s where s.id;
  if total > 0 then
    if not cfg.points_enabled then
      raise exception 'Points are turned off, so kudos cannot carry points right now';
    end if;
    if exists (select 1 from unnest(p_points) a where a > 0 and not (a = any (cfg.point_options))) then
      raise exception 'Points must be one of the allowed amounts (%)', array_to_string(cfg.point_options, ', ');
    end if;
    -- One give at a time per giver, so two at once can't both use the same allowance.
    perform 1 from public.people p where p.id = p_giver_id for update;
    if not found then
      raise exception 'Unknown giver';
    end if;
    used := public.points_given_since(p_giver_id, public.points_month_start(now(), p_timezone));
    if used + total > cfg.monthly_allowance then
      raise exception 'Not enough points left this month: % of % used, % more requested', used, cfg.monthly_allowance, total;
    end if;
  end if;

  created := public.create_kudos(p_giver_id, p_recipient_ids, p_value_id, p_message, p_source, p_context_permalink);

  insert into public.points_ledger (kind, person_id, amount, giver_id, kudos_id)
  select 'give', t.recipient_id, t.amount, p_giver_id, created.id
  from unnest(p_recipient_ids, p_points) as t (recipient_id, amount)
  where t.amount > 0;

  return created;
end;
$$;

-- ---------------------------------------------------------------------------
-- Redemptions
-- ---------------------------------------------------------------------------

-- A person asks for a prize: checks the option, reserves stock, holds the points.
-- p_shipping: {name, line1, line2, city, region, postal_code, country, phone}, apparel only.
create or replace function public.request_redemption(
  p_person_id uuid,
  p_prize_id uuid,
  p_denomination_id uuid,
  p_variant_id uuid,
  p_shipping jsonb
)
returns public.redemptions
language plpgsql
security invoker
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
begin
  select * into cfg from public.settings s where s.id;
  if not cfg.points_enabled then
    raise exception 'Points are turned off, so the prize shop is closed';
  end if;

  -- Lock the requester first: their requests run one at a time (no double spend).
  perform 1 from public.people p where p.id = p_person_id and p.is_active and not p.is_bot for update;
  if not found then
    raise exception 'Only active teammates can redeem prizes';
  end if;

  select * into prize from public.prizes z where z.id = p_prize_id for update;
  if not found or not prize.is_published or prize.is_archived then
    raise exception 'That prize is not available';
  end if;

  if prize.type = 'gift_card' then
    if p_variant_id is not null then
      raise exception 'Gift cards have amounts, not sizes';
    end if;
    select * into denom from public.prize_denominations d
    where d.id = p_denomination_id and d.prize_id = prize.id and d.is_active;
    if not found then
      raise exception 'Pick one of the gift card amounts';
    end if;
    cost := denom.point_cost;
    label := '$' || case when denom.value_cents % 100 = 0 then (denom.value_cents / 100)::text
                         else to_char(denom.value_cents / 100.0, 'FM999999990.00') end;
  elsif prize.type = 'apparel' then
    if p_denomination_id is not null then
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
    if p_denomination_id is not null or p_variant_id is not null then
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

  available := public.points_available(p_person_id);
  if available < cost then
    -- Raising rolls back the stock reservation above too.
    raise exception 'Not enough points: % available, % needed', available, cost;
  end if;

  insert into public.redemptions (
    person_id, prize_id, denomination_id, variant_id, prize_name, option_label, points, stock_reserved,
    ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postal_code, ship_country, ship_phone
  ) values (
    p_person_id, prize.id, denom.id, variant.id, prize.name, label, cost, reserved,
    ship ->> 'name', ship ->> 'line1', ship ->> 'line2', ship ->> 'city', ship ->> 'region',
    ship ->> 'postal_code', ship ->> 'country', ship ->> 'phone'
  )
  returning * into created;

  insert into public.points_ledger (kind, person_id, amount, redemption_id)
  values ('hold', p_person_id, cost, created.id);

  return created;
end;
$$;

-- An admin moves a redemption along (manual fulfillment).
--   approved: keeps the hold      declined: releases the hold and returns reserved stock
--   ordered: the hold becomes a final spend      shipped / delivered: no further charge
-- Declining after the order is placed is refused; use adjust_points() if something goes wrong.
create or replace function public.transition_redemption(
  p_redemption_id uuid,
  p_to text,
  p_actor text,
  p_note text,
  p_tracking_url text,
  p_gift_card_code text,
  p_provider_ref text
)
returns public.redemptions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.redemptions;
  prize_type text;
  code text := nullif(btrim(coalesce(p_gift_card_code, '')), '');
begin
  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  if not found then
    raise exception 'Redemption not found';
  end if;

  if not (
    (r.status = 'requested' and p_to in ('approved', 'declined'))
    or (r.status = 'approved' and p_to in ('ordered', 'declined'))
    or (r.status = 'ordered' and p_to in ('shipped', 'delivered'))
    or (r.status = 'shipped' and p_to = 'delivered')
  ) then
    if p_to = 'declined' then
      raise exception 'Cannot decline once the order is placed (it is %); use a manual points adjustment instead', r.status;
    end if;
    raise exception 'Cannot move a redemption from % to %', r.status, p_to;
  end if;

  select z.type into prize_type from public.prizes z where z.id = r.prize_id;
  if code is not null and prize_type <> 'gift_card' then
    raise exception 'Only gift cards have a code';
  end if;

  if p_to = 'declined' then
    insert into public.points_ledger (kind, person_id, amount, redemption_id, created_by)
    values ('release', r.person_id, r.points, r.id, p_actor);
    -- Give back only a unit this request actually took.
    if r.stock_reserved then
      if r.variant_id is not null then
        update public.prize_variants v set stock = v.stock + 1 where v.id = r.variant_id;
      else
        update public.prizes z set stock = z.stock + 1 where z.id = r.prize_id and z.stock is not null;
      end if;
    end if;
  elsif p_to = 'ordered' then
    insert into public.points_ledger (kind, person_id, amount, redemption_id, created_by)
    values ('spend', r.person_id, r.points, r.id, p_actor);
  end if;

  if code is not null then
    insert into public.redemption_codes (redemption_id, code) values (r.id, code)
    on conflict (redemption_id) do update set code = excluded.code;
  end if;

  update public.redemptions x set
    status = p_to,
    approved_at = case when p_to = 'approved' then now() else x.approved_at end,
    ordered_at = case when p_to = 'ordered' then now() else x.ordered_at end,
    shipped_at = case when p_to = 'shipped' then now() else x.shipped_at end,
    delivered_at = case when p_to = 'delivered' then now() else x.delivered_at end,
    declined_at = case when p_to = 'declined' then now() else x.declined_at end,
    tracking_url = coalesce(nullif(btrim(coalesce(p_tracking_url, '')), ''), x.tracking_url),
    admin_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), x.admin_note),
    provider_ref = coalesce(nullif(btrim(coalesce(p_provider_ref, '')), ''), x.provider_ref),
    updated_at = now()
  where x.id = r.id
  returning * into r;

  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin adjustments
-- ---------------------------------------------------------------------------

-- A manual change to someone's earned balance, with a required reason. It can't take what they
-- have available below zero.
create or replace function public.adjust_points(
  p_person_id uuid,
  p_amount integer,
  p_reason text,
  p_actor text
)
returns public.points_ledger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  available integer;
  created public.points_ledger;
begin
  if p_amount is null or p_amount = 0 then
    raise exception 'Enter a points amount other than zero';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'A reason is required for every adjustment';
  end if;
  perform 1 from public.people p where p.id = p_person_id for update;
  if not found then
    raise exception 'Unknown person';
  end if;
  available := public.points_available(p_person_id);
  if available + p_amount < 0 then
    raise exception 'That would take the balance below zero (% available)', available;
  end if;
  insert into public.points_ledger (kind, person_id, amount, reason, created_by)
  values ('adjust', p_person_id, p_amount, btrim(p_reason), p_actor)
  returning * into created;
  return created;
end;
$$;

-- ---------------------------------------------------------------------------
-- Leaderboard (read-only totals)
-- ---------------------------------------------------------------------------

-- Points received in kudos per person in [p_from, p_to) (null = no bound), most first. Only
-- totals leave the function, never who gave whom. Members get rows only while points and the
-- leaderboard are on; admins always; the service role (no signed-in user: Slack, cron, staging
-- open access) always. anon can't call it.
create or replace function public.points_leaderboard(p_from timestamptz, p_to timestamptz, p_limit integer)
returns table (person_id uuid, earned integer, givers integer)
language sql
stable
security definer
set search_path = ''
as $$
  select l.person_id, sum(l.amount)::integer as earned, count(distinct l.giver_id)::integer as givers
  from public.points_ledger l
  where l.kind = 'give'
    and (p_from is null or l.created_at >= p_from)
    and (p_to is null or l.created_at < p_to)
    and (
      auth.uid() is null
      or public.is_admin()
      or (public.is_member() and exists (
        select 1 from public.settings s where s.id and s.points_enabled and s.leaderboard_enabled
      ))
    )
  group by l.person_id
  order by earned desc, givers desc, l.person_id
  limit least(greatest(coalesce(p_limit, 10), 1), 100)
$$;

revoke execute on function public.points_leaderboard(timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.points_leaderboard(timestamptz, timestamptz, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Grants: service role only
-- ---------------------------------------------------------------------------

revoke execute on function public.points_month_start(timestamptz, text) from public, anon, authenticated;
revoke execute on function public.points_available(uuid) from public, anon, authenticated;
revoke execute on function public.points_given_since(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.request_redemption(uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.transition_redemption(uuid, text, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.adjust_points(uuid, integer, text, text) from public, anon, authenticated;

grant execute on function public.points_month_start(timestamptz, text) to service_role;
grant execute on function public.points_available(uuid) to service_role;
grant execute on function public.points_given_since(uuid, timestamptz) to service_role;
grant execute on function public.create_kudos_with_points(uuid, uuid[], integer[], uuid, text, text, text, text) to service_role;
grant execute on function public.request_redemption(uuid, uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.transition_redemption(uuid, text, text, text, text, text, text) to service_role;
grant execute on function public.adjust_points(uuid, integer, text, text) to service_role;
