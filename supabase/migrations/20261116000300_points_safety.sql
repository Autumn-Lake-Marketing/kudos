-- Kudos review fixes: points writes that can't deadlock, admin adjustments that run once per
-- form, and gift cards bought as they were requested. Repo file only: apply it by hand when Avi
-- says so (see the README). Additive and safe to run more than once; keeps every row (the only
-- update fills the new snapshot columns on open gift-card requests).
--
--   1. (review F8) Every function that locks a person row before writing ledger rows now takes
--      "for no key update" instead of "for update". Two writes for the same person still run one
--      after the other, but the lock no longer conflicts with the key-share lock a ledger row's
--      foreign key takes on the other person, so A→B and B→A (or a give during a bulk change)
--      can't deadlock. Signatures and rules are unchanged.
--   2. (review F12) adjust_points_once() / adjust_points_bulk_once(): Admin > Points forms carry a
--      one-time key (points_requests). Sending the same form again returns the entries it already
--      made instead of a second set.
--   3. (review F13) redemptions.tremendous_product_id / value_cents: the gift card's product and
--      face value when it was requested. Orders are placed from this snapshot.

-- ---------------------------------------------------------------------------
-- F13: snapshot of the gift card on the redemption
-- ---------------------------------------------------------------------------

alter table public.redemptions
  add column if not exists tremendous_product_id text
    check (tremendous_product_id is null or tremendous_product_id ~ '^[A-Z0-9]{4,20}$'),
  add column if not exists value_cents integer check (value_cents is null or value_cents > 0);

comment on column public.redemptions.tremendous_product_id is
  'The Tremendous product the gift-card amount was mapped to when requested; the order buys this one.';
comment on column public.redemptions.value_cents is
  'The gift card''s face value when requested (cents).';

-- Backfill: open gift-card requests take the current mapping, which is what they would have
-- bought before this change. Finished, declined and already-ordered ones are left as they are.
update public.redemptions r
set tremendous_product_id = d.tremendous_product_id,
    value_cents = d.value_cents
from public.prize_denominations d
where d.id = r.denomination_id
  and r.status in ('requested', 'approved')
  and r.value_cents is null;

-- ---------------------------------------------------------------------------
-- F8: request_redemption() with the lighter person lock, and the F13 snapshot
-- ---------------------------------------------------------------------------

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

  -- Lock the requester first: their requests run one at a time (no double spend). "No key
  -- update" so it doesn't block the key-share locks foreign keys take (no deadlocks with gives).
  perform 1 from public.people p where p.id = p_person_id and p.is_active and not p.is_bot for no key update;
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

  -- The gift card's product and face value as they are now (review F13): the order is placed
  -- from this snapshot, so re-mapping the amount later can't change what this request buys.
  insert into public.redemptions (
    person_id, prize_id, denomination_id, variant_id, prize_name, option_label, points, stock_reserved, request_key,
    tremendous_product_id, value_cents,
    ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postal_code, ship_country, ship_phone
  ) values (
    p_person_id, prize.id, denom.id, variant.id, prize.name, label, cost, reserved, p_request_key,
    denom.tremendous_product_id, denom.value_cents,
    ship ->> 'name', ship ->> 'line1', ship ->> 'line2', ship ->> 'city', ship ->> 'region',
    ship ->> 'postal_code', ship ->> 'country', ship ->> 'phone'
  )
  returning * into created;

  insert into public.points_ledger (kind, person_id, amount, redemption_id)
  values ('hold', p_person_id, cost, created.id);

  return created;
end;
$$;

-- Same as before, with the lighter lock.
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
  perform 1 from public.people p where p.id = p_person_id for no key update;

  select * into r from public.redemptions x where x.person_id = p_person_id and x.request_key = p_request_key;
  if found then
    return jsonb_build_object('created', false, 'redemption', to_jsonb(r));
  end if;

  select * into r from public.request_redemption(p_person_id, p_prize_id, p_denomination_id, p_variant_id, p_shipping, p_request_key);
  return jsonb_build_object('created', true, 'redemption', to_jsonb(r));
end;
$$;

-- ---------------------------------------------------------------------------
-- F8: adjustments with the lighter lock (rules unchanged)
-- ---------------------------------------------------------------------------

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
  perform 1 from public.people p where p.id = p_person_id for no key update;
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

create or replace function public.adjust_points_bulk(
  p_person_ids uuid[],
  p_amount integer,
  p_reason text,
  p_actor text
)
returns setof public.points_ledger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  ids uuid[];
  short text;
  missing integer;
begin
  if p_amount is null or p_amount = 0 then
    raise exception 'Enter a points amount other than zero';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'A reason is required for every adjustment';
  end if;

  -- Each person once, in id order (so two bulk changes at the same time lock in the same order).
  select coalesce(array_agg(distinct x order by x), '{}') into ids from unnest(p_person_ids) x where x is not null;
  if cardinality(ids) = 0 then
    raise exception 'Pick at least one person';
  end if;
  if cardinality(ids) > 1000 then
    raise exception 'Pick at most 1000 people at once';
  end if;

  -- Lock everyone first: no give, redemption or other adjustment for them runs until this ends.
  perform 1 from public.people p where p.id = any (ids) order by p.id for no key update;
  select cardinality(ids) - count(*) into missing from public.people p where p.id = any (ids);
  if missing > 0 then
    raise exception 'Unknown person';
  end if;

  -- Taking points away: nobody may end up below zero. Name everyone who would.
  if p_amount < 0 then
    select string_agg(format('%s (%s available)', p.display_name, public.points_available(p.id)), ', ' order by p.display_name)
      into short
    from public.people p
    where p.id = any (ids) and public.points_available(p.id) + p_amount < 0;
    if short is not null then
      raise exception 'That would take these balances below zero, so nothing was changed: %', short;
    end if;
  end if;

  return query
    insert into public.points_ledger (kind, person_id, amount, reason, created_by)
    select 'adjust', x, p_amount, btrim(p_reason), p_actor from unnest(ids) x
    returning *;
end;
$$;

-- ---------------------------------------------------------------------------
-- F12: one Admin > Points form, one set of entries
-- ---------------------------------------------------------------------------

-- The form's one-time key and the ledger entries it made. Written only by the functions below
-- (service role); admins may read it.
create table if not exists public.points_requests (
  request_key text primary key check (request_key ~ '^[A-Za-z0-9-]{16,64}$'),
  kind text not null check (kind in ('adjust', 'bulk')),
  entry_ids uuid[] not null,
  created_by text,
  created_at timestamptz not null default now()
);

alter table public.points_requests enable row level security;
drop policy if exists points_requests_select_admins on public.points_requests;
create policy points_requests_select_admins on public.points_requests
  for select to authenticated using (public.is_admin());

-- The entries a key already made, oldest first (null when the key is new).
create or replace function public.points_request_entries(p_request_key text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at, l.id), '[]'::jsonb)
  from public.points_requests q
  join public.points_ledger l on l.id = any (q.entry_ids)
  where q.request_key = p_request_key
$$;

-- "Adjust points" once per form: {created, entries}. A repeat returns the first entry.
create or replace function public.adjust_points_once(
  p_request_key text,
  p_person_id uuid,
  p_amount integer,
  p_reason text,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  e public.points_ledger;
begin
  if p_request_key is null or p_request_key !~ '^[A-Za-z0-9-]{16,64}$' then
    raise exception 'This form is out of date. Reload the page and try again';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('points:' || p_request_key, 0));
  if exists (select 1 from public.points_requests q where q.request_key = p_request_key) then
    return jsonb_build_object('created', false, 'entries', public.points_request_entries(p_request_key));
  end if;
  e := public.adjust_points(p_person_id, p_amount, p_reason, p_actor);
  insert into public.points_requests (request_key, kind, entry_ids, created_by) values (p_request_key, 'adjust', array[e.id], p_actor);
  return jsonb_build_object('created', true, 'entries', jsonb_build_array(to_jsonb(e)));
end;
$$;

-- "Give points" (bulk) once per form: {created, entries}, all or nothing as before.
create or replace function public.adjust_points_bulk_once(
  p_request_key text,
  p_person_ids uuid[],
  p_amount integer,
  p_reason text,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  ids uuid[];
begin
  if p_request_key is null or p_request_key !~ '^[A-Za-z0-9-]{16,64}$' then
    raise exception 'This form is out of date. Reload the page and try again';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('points:' || p_request_key, 0));
  if exists (select 1 from public.points_requests q where q.request_key = p_request_key) then
    return jsonb_build_object('created', false, 'entries', public.points_request_entries(p_request_key));
  end if;
  select coalesce(array_agg(b.id), '{}') into ids from public.adjust_points_bulk(p_person_ids, p_amount, p_reason, p_actor) b;
  insert into public.points_requests (request_key, kind, entry_ids, created_by) values (p_request_key, 'bulk', ids, p_actor);
  return jsonb_build_object('created', true, 'entries', public.points_request_entries(p_request_key));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service role only (called after assertAdmin() / the signed-in requester check)
-- ---------------------------------------------------------------------------

revoke execute on function public.request_redemption(uuid, uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
revoke execute on function public.request_redemption_once(uuid, uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
revoke execute on function public.adjust_points(uuid, integer, text, text) from public, anon, authenticated;
revoke execute on function public.adjust_points_bulk(uuid[], integer, text, text) from public, anon, authenticated;
revoke execute on function public.points_request_entries(text) from public, anon, authenticated;
revoke execute on function public.adjust_points_once(text, uuid, integer, text, text) from public, anon, authenticated;
revoke execute on function public.adjust_points_bulk_once(text, uuid[], integer, text, text) from public, anon, authenticated;
grant execute on function public.request_redemption(uuid, uuid, uuid, uuid, jsonb, text) to service_role;
grant execute on function public.request_redemption_once(uuid, uuid, uuid, uuid, jsonb, text) to service_role;
grant execute on function public.adjust_points(uuid, integer, text, text) to service_role;
grant execute on function public.adjust_points_bulk(uuid[], integer, text, text) to service_role;
grant execute on function public.points_request_entries(text) to service_role;
grant execute on function public.adjust_points_once(text, uuid, integer, text, text) to service_role;
grant execute on function public.adjust_points_bulk_once(text, uuid[], integer, text, text) to service_role;
