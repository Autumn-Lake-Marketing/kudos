-- Kudos: one checkout makes one redemption. Repo file only: apply it by hand when Avi says so
-- (see the README). Additive and safe to run more than once; nothing outside the Kudos tables.
--
-- Before this, a double click, a submit before the page was interactive, or the same prize asked
-- for from two tabs could create two redemptions (and with "Auto-approve gift cards" both would
-- be ordered). Now:
--   1. Each checkout page carries a one-time key (request_key). Sending it again returns the
--      redemption it already made instead of a second one (unique per person).
--   2. The same person asking for the same prize and option again within 60 seconds is refused
--      with a friendly message, whatever the key (the two-tab case).
--   3. request_redemption_once() also says whether it made a new redemption, so the admins'
--      notice and auto-approve run once, for the new one only.
-- The points rules don't change: the hold is still written in the same transaction as the
-- redemption, under the same per-person lock.

alter table public.redemptions
  add column if not exists request_key text
    check (request_key is null or request_key ~ '^[A-Za-z0-9-]{16,64}$');

comment on column public.redemptions.request_key is
  'One-time key from the checkout page; a repeat with the same key returns this redemption.';

create unique index if not exists redemptions_person_request_key_idx
  on public.redemptions (person_id, request_key) where request_key is not null;

-- The old five-argument version is replaced (a new optional key). Callers that pass five
-- arguments by name, like the app before this change, still work.
drop function if exists public.request_redemption(uuid, uuid, uuid, uuid, jsonb);

-- A person asks for a prize: checks the option, reserves stock, holds the points (as before), now
-- once per checkout key and not twice within a minute.
create or replace function public.request_redemption(
  p_person_id uuid,
  p_prize_id uuid,
  p_denomination_id uuid,
  p_variant_id uuid,
  p_shipping jsonb,
  p_request_key text default null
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

  -- The same checkout sent again (a double click, a resubmit before the page was interactive, a
  -- retried request): give back the redemption it already made. The person lock above means a
  -- repeat waits for the first one and then finds it.
  if p_request_key is not null then
    select * into created from public.redemptions r where r.person_id = p_person_id and r.request_key = p_request_key;
    if found then
      return created;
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

  -- The same prize and option asked for again within a minute from another checkout (a second
  -- tab): almost always a mistake, and with auto-approve both would be bought. Declined requests
  -- don't count. Checked under the person lock, so two tabs can't both get past it. Only reached
  -- when they could afford it again (otherwise "not enough points" already says no).
  if exists (
    select 1 from public.redemptions r
    where r.person_id = p_person_id
      and r.prize_id = prize.id
      and r.denomination_id is not distinct from p_denomination_id
      and r.variant_id is not distinct from p_variant_id
      and r.status <> 'declined'
      and r.requested_at > clock_timestamp() - interval '60 seconds'
  ) then
    raise exception 'You asked for this same prize less than a minute ago, so we didn''t place it twice. Check My redemptions';
  end if;

  insert into public.redemptions (
    person_id, prize_id, denomination_id, variant_id, prize_name, option_label, points, stock_reserved, request_key,
    ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postal_code, ship_country, ship_phone
  ) values (
    p_person_id, prize.id, denom.id, variant.id, prize.name, label, cost, reserved, p_request_key,
    ship ->> 'name', ship ->> 'line1', ship ->> 'line2', ship ->> 'city', ship ->> 'region',
    ship ->> 'postal_code', ship ->> 'country', ship ->> 'phone'
  )
  returning * into created;

  insert into public.points_ledger (kind, person_id, amount, redemption_id)
  values ('hold', p_person_id, cost, created.id);

  return created;
end;
$$;

-- The checkout's entry point: the redemption, and whether this call made it (false = the same
-- key was already used, so nothing new was held, notified or approved).
create or replace function public.request_redemption_once(
  p_person_id uuid,
  p_prize_id uuid,
  p_denomination_id uuid,
  p_variant_id uuid,
  p_shipping jsonb,
  p_request_key text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.redemptions;
begin
  if p_request_key is null then
    raise exception 'This checkout is missing its key. Reload the page and try again';
  end if;

  -- Same lock as request_redemption(): a repeat waits for the first call, then finds its row.
  perform 1 from public.people p where p.id = p_person_id for update;

  select * into r from public.redemptions x where x.person_id = p_person_id and x.request_key = p_request_key;
  if found then
    return jsonb_build_object('created', false, 'redemption', to_jsonb(r));
  end if;

  select * into r from public.request_redemption(p_person_id, p_prize_id, p_denomination_id, p_variant_id, p_shipping, p_request_key);
  return jsonb_build_object('created', true, 'redemption', to_jsonb(r));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service role only (called server-side after the signed-in teammate is checked)
-- ---------------------------------------------------------------------------

revoke execute on function public.request_redemption(uuid, uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
revoke execute on function public.request_redemption_once(uuid, uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.request_redemption(uuid, uuid, uuid, uuid, jsonb, text) to service_role;
grant execute on function public.request_redemption_once(uuid, uuid, uuid, uuid, jsonb, text) to service_role;
