-- Kudos order tracking, delivery details and the order queue (feat/order-tracking-delivery, Avi
-- Dec 27, 2026). Repo file only: apply it by hand in the SQL editor, right after
-- 20261221000100_kudos_v1_launch_hardening.sql and BEFORE deploying the code that uses it. Safe to
-- run more than once. It touches only Kudos objects (the shared Supabase project has other apps'
-- tables), adds no rows and changes no existing rows.
--
--   1. Delivery details on redemptions and direct_gifts (each order keeps its own snapshot): "no
--      apartment", address type, business hours, where to leave it, gate code, how the address was
--      checked. Older orders keep nulls ("Not provided"). New orders need them: the functions refuse
--      a new physical order without them.
--   2. kudos_saved_addresses: one saved address per teammate. Read by that person and full admins
--      only (not rewards managers); written by service-role functions only. The first physical order
--      saves it in the same transaction.
--   3. kudos_address_checks: what the review step confirmed (a salted hash, never the address), so
--      the final submit must be exactly what was reviewed, by the same person. Service role only.
--   4. kudos_order_claims: who is buying an order. One open claim per order, taken under the order
--      row's lock. No purchase without it; while it's open the order can't be declined, cancelled or
--      sent somewhere else.
--   5. gift_orders: the store actually used and an acknowledged over-price warning.
--      prize_sourcing: a backup buy link (never Amazon).
--   6. kudos_status_links: the private token behind the public status page. Service role only.
--   7. kudos_order_dms: one row per order and stage, made in the same transaction as the stage, so each
--      stage's DM goes out at most once and one that never went out is always seen. Service role only.
--   8. The older ways to order or ship (kudos_record_gift_order(), kudos_ship_gift(),
--      kudos_record_direct_gift_order(), kudos_ship_direct_gift(), request_redemption() for things we
--      ship) now refuse, and transition_redemption() checks the purchase and the tracking itself.

-- ---------------------------------------------------------------------------
-- 1. Delivery details on each order
-- ---------------------------------------------------------------------------

alter table public.redemptions
  add column if not exists ship_no_unit boolean,
  add column if not exists ship_address_type text,
  add column if not exists ship_business_hours text,
  add column if not exists ship_leave_at text,
  add column if not exists ship_gate_code text,
  add column if not exists ship_validation text,
  add column if not exists tracking_confirmed boolean not null default false;

alter table public.direct_gifts
  add column if not exists ship_no_unit boolean,
  add column if not exists ship_address_type text,
  add column if not exists ship_business_hours text,
  add column if not exists ship_leave_at text,
  add column if not exists ship_gate_code text,
  add column if not exists ship_validation text,
  add column if not exists tracking_confirmed boolean not null default false;

alter table public.redemptions drop constraint if exists redemptions_delivery_details_check;
alter table public.redemptions add constraint redemptions_delivery_details_check check (
  (ship_address_type is null or ship_address_type in ('residential', 'business'))
  and (ship_business_hours is null or char_length(ship_business_hours) between 1 and 120)
  and (ship_leave_at is null or char_length(ship_leave_at) between 1 and 200)
  and (ship_gate_code is null or char_length(ship_gate_code) between 1 and 40)
  and (ship_validation is null or ship_validation in ('confirmed', 'format_only', 'unconfirmed'))
);
alter table public.direct_gifts drop constraint if exists direct_gifts_delivery_details_check;
alter table public.direct_gifts add constraint direct_gifts_delivery_details_check check (
  (ship_address_type is null or ship_address_type in ('residential', 'business'))
  and (ship_business_hours is null or char_length(ship_business_hours) between 1 and 120)
  and (ship_leave_at is null or char_length(ship_leave_at) between 1 and 200)
  and (ship_gate_code is null or char_length(ship_gate_code) between 1 and 40)
  and (ship_validation is null or ship_validation in ('confirmed', 'format_only', 'unconfirmed'))
);

comment on column public.redemptions.tracking_confirmed is
  'The tracking was entered through kudos_ship_order(), which checks it. Older links never were (one can be a private order page), so the public status page leaves them out until an admin replaces the tracking.';
comment on column public.direct_gifts.tracking_confirmed is
  'The tracking was entered through kudos_ship_order(), which checks it. Older links stay off the public status page.';
comment on column public.redemptions.ship_validation is
  'How the address was checked: confirmed (Google confirmed it), format_only (format, state and ZIP only), unconfirmed (Google couldn''t confirm it and the person confirmed it themselves). Null = an older order.';
comment on column public.direct_gifts.ship_validation is
  'How the address was checked: confirmed, format_only or unconfirmed. Null = an older gift.';

-- The delivery details of a new order, checked and cleaned: US addresses only, phone as +1 and ten
-- digits, every field the forms ask for. Raises with the field's name when something is missing or
-- wrong. The app checks the same in src/lib/address before this, on the server, and the state against
-- the ZIP too: that table stays in one place (zip.ts), so the two can't disagree about a valid address.
create or replace function public.kudos_clean_delivery(p jsonb)
returns jsonb
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  a jsonb;
  k text;
  digits text;
  limits jsonb := '{"name":200,"line1":200,"line2":200,"city":120,"business_hours":120,"leave_at":200,"gate_code":40}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A shipping address is required for physical items';
  end if;
  a := jsonb_build_object(
    'name', nullif(btrim(p ->> 'name'), ''),
    'line1', nullif(btrim(p ->> 'line1'), ''),
    'line2', nullif(btrim(p ->> 'line2'), ''),
    'no_unit', coalesce((p ->> 'no_unit')::boolean, false),
    'city', nullif(btrim(p ->> 'city'), ''),
    'region', upper(nullif(btrim(p ->> 'region'), '')),
    'postal_code', nullif(btrim(p ->> 'postal_code'), ''),
    'country', 'United States',
    'phone', nullif(btrim(p ->> 'phone'), ''),
    'address_type', nullif(btrim(p ->> 'address_type'), ''),
    'business_hours', nullif(btrim(p ->> 'business_hours'), ''),
    'leave_at', nullif(btrim(p ->> 'leave_at'), ''),
    'gate_code', nullif(btrim(p ->> 'gate_code'), ''),
    'validation', nullif(btrim(p ->> 'validation'), '')
  );
  for k in select jsonb_object_keys(limits) loop
    if char_length(a ->> k) > (limits ->> k)::integer then
      raise exception 'The delivery details are too long. Shorten them and try again';
    end if;
    if a ->> k ~ '[[:cntrl:]]' then
      raise exception 'The delivery details have a character we can''t use. Type them again';
    end if;
  end loop;
  if coalesce(btrim(p ->> 'country'), 'United States') not in ('United States', 'US') then
    raise exception 'Gifts ship to United States addresses only';
  end if;
  if a ->> 'name' is null or a ->> 'name' !~ '\S\s+\S' then
    raise exception 'Enter a full name (first and last)';
  end if;
  digits := regexp_replace(coalesce(a ->> 'phone', ''), '\D', '', 'g');
  if digits ~ '^1\d{10}$' then
    digits := substr(digits, 2);
  end if;
  if digits !~ '^[2-9]\d{2}[2-9]\d{6}$' then
    raise exception 'Enter a 10-digit US phone number';
  end if;
  a := jsonb_set(a, '{phone}', to_jsonb('+1' || digits));
  if a ->> 'line1' is null or a ->> 'line1' !~ '[[:alpha:]]' then
    raise exception 'Enter the street address';
  end if;
  if a ->> 'line2' is not null then
    a := jsonb_set(a, '{no_unit}', 'false'::jsonb);
  elsif not (a ->> 'no_unit')::boolean then
    raise exception 'Enter the apartment, suite or unit, or say there isn''t one';
  end if;
  if a ->> 'city' is null then
    raise exception 'Enter the city';
  end if;
  if a ->> 'region' is null or a ->> 'region' !~ '^(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])$' then
    raise exception 'Pick the state';
  end if;
  if a ->> 'postal_code' is null or a ->> 'postal_code' !~ '^\d{5}(-\d{4})?$' then
    raise exception 'Enter a ZIP code like 12345 or 12345-6789';
  end if;
  if a ->> 'address_type' is null or a ->> 'address_type' not in ('residential', 'business') then
    raise exception 'Say if it''s a home or a business address';
  end if;
  if a ->> 'address_type' = 'business' and a ->> 'business_hours' is null then
    raise exception 'Enter the business hours';
  end if;
  if a ->> 'address_type' = 'residential' then
    a := jsonb_set(a, '{business_hours}', 'null'::jsonb);
  end if;
  if a ->> 'leave_at' is null then
    raise exception 'Say where to leave the package';
  end if;
  if a ->> 'validation' is null or a ->> 'validation' not in ('confirmed', 'format_only', 'unconfirmed') then
    raise exception 'Review the address before you confirm it';
  end if;
  return a;
end;
$$;
revoke execute on function public.kudos_clean_delivery(jsonb) from public, anon, authenticated;
grant execute on function public.kudos_clean_delivery(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Saved addresses
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_saved_addresses (
  person_id uuid primary key references public.people (id) on delete cascade,
  ship_name text not null check (char_length(ship_name) between 1 and 200),
  ship_phone text not null check (ship_phone ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  ship_line1 text not null check (char_length(ship_line1) between 1 and 200),
  ship_line2 text check (char_length(ship_line2) between 1 and 200),
  ship_no_unit boolean not null default false,
  ship_city text not null check (char_length(ship_city) between 1 and 120),
  ship_region text not null check (ship_region ~ '^[A-Z]{2}$'),
  ship_postal_code text not null check (ship_postal_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
  ship_country text not null default 'United States' check (ship_country = 'United States'),
  ship_address_type text not null check (ship_address_type in ('residential', 'business')),
  ship_business_hours text check (char_length(ship_business_hours) between 1 and 120),
  ship_leave_at text not null check (char_length(ship_leave_at) between 1 and 200),
  ship_gate_code text check (char_length(ship_gate_code) between 1 and 40),
  ship_validation text not null check (ship_validation in ('confirmed', 'format_only', 'unconfirmed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ship_line2 is not null or ship_no_unit),
  check (ship_address_type <> 'business' or ship_business_hours is not null)
);
comment on table public.kudos_saved_addresses is
  'One saved delivery address per teammate. Read by that person and full admins (owners, admins, super admins) only, never rewards managers. Written by the service-role functions after the server matched the signed-in person.';

drop trigger if exists kudos_saved_addresses_set_updated_at on public.kudos_saved_addresses;
create trigger kudos_saved_addresses_set_updated_at before update on public.kudos_saved_addresses
  for each row execute function public.set_updated_at();

alter table public.kudos_saved_addresses enable row level security;
revoke all on table public.kudos_saved_addresses from public, anon, authenticated;
grant select on table public.kudos_saved_addresses to authenticated;
grant select, insert, update, delete on table public.kudos_saved_addresses to service_role;
drop policy if exists kudos_saved_addresses_select on public.kudos_saved_addresses;
create policy kudos_saved_addresses_select on public.kudos_saved_addresses
  for select to authenticated
  using (person_id = (select public.my_person_id()) or (select public.is_admin()));

-- Saves a cleaned address for a person. p_replace false: only when they have none yet (the first
-- order). True when it wrote.
create or replace function public.kudos_store_address(p_person_id uuid, p_clean jsonb, p_replace boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  wrote boolean;
begin
  insert into public.kudos_saved_addresses as s (
    person_id, ship_name, ship_phone, ship_line1, ship_line2, ship_no_unit, ship_city, ship_region, ship_postal_code,
    ship_address_type, ship_business_hours, ship_leave_at, ship_gate_code, ship_validation
  ) values (
    p_person_id, p_clean ->> 'name', p_clean ->> 'phone', p_clean ->> 'line1', p_clean ->> 'line2', (p_clean ->> 'no_unit')::boolean,
    p_clean ->> 'city', p_clean ->> 'region', p_clean ->> 'postal_code', p_clean ->> 'address_type', p_clean ->> 'business_hours',
    p_clean ->> 'leave_at', p_clean ->> 'gate_code', p_clean ->> 'validation'
  )
  on conflict (person_id) do update set
    ship_name = excluded.ship_name, ship_phone = excluded.ship_phone, ship_line1 = excluded.ship_line1, ship_line2 = excluded.ship_line2,
    ship_no_unit = excluded.ship_no_unit, ship_city = excluded.ship_city, ship_region = excluded.ship_region,
    ship_postal_code = excluded.ship_postal_code, ship_address_type = excluded.ship_address_type,
    ship_business_hours = excluded.ship_business_hours, ship_leave_at = excluded.ship_leave_at,
    ship_gate_code = excluded.ship_gate_code, ship_validation = excluded.ship_validation
    where p_replace
  returning true into wrote;
  return coalesce(wrote, false);
end;
$$;
revoke execute on function public.kudos_store_address(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.kudos_store_address(uuid, jsonb, boolean) to service_role;

-- /me/settings: the signed-in person's own address (the server passes the person it matched).
create or replace function public.kudos_save_my_address(p_person_id uuid, p_delivery jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean jsonb := public.kudos_clean_delivery(p_delivery);
  saved public.kudos_saved_addresses;
begin
  perform 1 from public.people p
  where p.id = p_person_id and p.is_active and not p.is_bot and not p.is_guest
  for no key update;
  if not found then
    raise exception 'Only active teammates can save an address';
  end if;
  perform public.kudos_store_address(p_person_id, clean, true);
  select * into saved from public.kudos_saved_addresses s where s.person_id = p_person_id;
  return to_jsonb(saved);
end;
$$;
revoke execute on function public.kudos_save_my_address(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_save_my_address(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Address checks (the review step)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_address_checks (
  id uuid primary key default gen_random_uuid(),
  -- Who reviewed it: "person:<id>", or "admin:<email>" for a gift an admin sends.
  checked_by text not null check (char_length(checked_by) between 1 and 400),
  -- SHA-256 of the check's id and every delivery field as typed, and of the suggested version.
  entered_hash text not null check (entered_hash ~ '^[0-9a-f]{64}$'),
  entered_status text not null check (entered_status in ('confirmed', 'format_only', 'unconfirmed')),
  suggested_hash text check (suggested_hash ~ '^[0-9a-f]{64}$'),
  -- This check asked Google (counted for the per-person limit).
  asked_google boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists kudos_address_checks_by_idx on public.kudos_address_checks (checked_by, created_at desc);
comment on table public.kudos_address_checks is
  'What an address review step confirmed: who, and hashes of exactly what was shown. Never the address or Google''s answer. Rows older than a day are removed. Service role only.';

alter table public.kudos_address_checks enable row level security;
revoke all on table public.kudos_address_checks from public, anon, authenticated;
grant select, insert, update, delete on table public.kudos_address_checks to service_role;
drop policy if exists kudos_address_checks_no_access on public.kudos_address_checks;
create policy kudos_address_checks_no_access on public.kudos_address_checks
  for select to authenticated using (false);

-- Starts a check: its id, and whether this person may still ask Google (the per-minute and per-day
-- limits). The row is claimed here, so clicking many times at once can't go over the limit.
create or replace function public.kudos_start_address_check(p_checked_by text, p_wants_google boolean, p_per_minute integer, p_per_day integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  created public.kudos_address_checks;
  allowed boolean := false;
begin
  if nullif(btrim(coalesce(p_checked_by, '')), '') is null then
    raise exception 'Who is checking is required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kudos_address_check:' || p_checked_by, 0));
  delete from public.kudos_address_checks c where c.created_at < now() - interval '1 day';
  if p_wants_google then
    allowed := (select count(*) from public.kudos_address_checks c where c.checked_by = p_checked_by and c.asked_google and c.created_at > now() - interval '1 minute') < p_per_minute
      and (select count(*) from public.kudos_address_checks c where c.checked_by = p_checked_by and c.asked_google) < p_per_day;
  end if;
  -- Hashes no address has until the check is finished.
  insert into public.kudos_address_checks (checked_by, entered_hash, entered_status, asked_google)
  values (p_checked_by, repeat('0', 64), 'format_only', allowed)
  returning * into created;
  return jsonb_build_object('id', created.id, 'google', allowed);
end;
$$;
revoke execute on function public.kudos_start_address_check(text, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.kudos_start_address_check(text, boolean, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Claims, 5. the purchase, and the backup link
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_order_claims (
  id uuid primary key default gen_random_uuid(),
  redemption_id uuid references public.redemptions (id) on delete cascade,
  direct_gift_id uuid references public.direct_gifts (id) on delete cascade,
  claimed_by text not null check (char_length(claimed_by) between 1 and 320),
  claimed_by_person_id uuid references public.people (id) on delete set null,
  claimed_at timestamptz not null default now(),
  released_at timestamptz,
  released_by text check (char_length(released_by) <= 320),
  check (num_nonnulls(redemption_id, direct_gift_id) = 1),
  check ((released_at is null) = (released_by is null))
);
create unique index if not exists kudos_order_claims_open_redemption_idx on public.kudos_order_claims (redemption_id) where released_at is null;
create unique index if not exists kudos_order_claims_open_gift_idx on public.kudos_order_claims (direct_gift_id) where released_at is null;
create index if not exists kudos_order_claims_redemption_idx on public.kudos_order_claims (redemption_id);
create index if not exists kudos_order_claims_gift_idx on public.kudos_order_claims (direct_gift_id);
create index if not exists kudos_order_claims_person_idx on public.kudos_order_claims (claimed_by_person_id);
comment on table public.kudos_order_claims is
  'Who is buying an order (Order queue). One open claim per order; a released one stays as history. Admins and rewards managers read it; only the service-role functions write it.';

alter table public.kudos_order_claims enable row level security;
revoke all on table public.kudos_order_claims from public, anon, authenticated;
grant select on table public.kudos_order_claims to authenticated;
grant select, insert, update, delete on table public.kudos_order_claims to service_role;
drop policy if exists kudos_order_claims_select on public.kudos_order_claims;
create policy kudos_order_claims_select on public.kudos_order_claims
  for select to authenticated using ((select public.can_fulfil_rewards()));

alter table public.gift_orders
  add column if not exists retailer text,
  add column if not exists points_value_cents integer,
  add column if not exists over_price_ack_by text;
alter table public.gift_orders drop constraint if exists gift_orders_purchase_check;
alter table public.gift_orders add constraint gift_orders_purchase_check check (
  (retailer is null or char_length(btrim(retailer)) between 1 and 120)
  and (points_value_cents is null or points_value_cents >= 0)
  and (over_price_ack_by is null or char_length(over_price_ack_by) between 1 and 320)
);
comment on column public.gift_orders.retailer is 'The store actually used (null on orders recorded before 20261228000100).';
comment on column public.gift_orders.points_value_cents is 'What the points were worth at 10 points = $1 when it was bought (a direct gift: the gift''s points then).';
comment on column public.gift_orders.over_price_ack_by is 'Who bought it knowing it cost more than its points are worth (null = it didn''t).';

alter table public.prize_sourcing
  add column if not exists backup_buy_url text,
  add column if not exists backup_supplier text;
alter table public.prize_sourcing drop constraint if exists prize_sourcing_backup_check;
alter table public.prize_sourcing add constraint prize_sourcing_backup_check check (
  (backup_buy_url is null or (
    char_length(backup_buy_url) <= 1000
    and backup_buy_url ~ '^https://[^[:space:]]+$'
    -- Never Amazon or its short links (src/lib/premium/amazon.ts checks the parsed host).
    and backup_buy_url !~* '^https://([^/?#]*[.@])?(amazon\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})|amzn\.[a-z]+|a\.co)\.?([:/?#]|$)'
  ))
  and (backup_supplier is null or char_length(btrim(backup_supplier)) between 1 and 120)
);
comment on column public.prize_sourcing.backup_buy_url is 'Another store to buy it from (https, never Amazon). Admin-only like the main link; the daily check never reads it.';
grant insert (backup_buy_url, backup_supplier) on table public.prize_sourcing to authenticated;
grant update (backup_buy_url, backup_supplier) on table public.prize_sourcing to authenticated;

-- The open claim on an order, or null. (Call it with the order's row locked.)
create or replace function public.kudos_open_claim(p_kind text, p_id uuid)
returns public.kudos_order_claims
language sql
stable
security definer
set search_path = ''
as $$
  select c.* from public.kudos_order_claims c
  where c.released_at is null
    and case p_kind when 'request' then c.redemption_id = p_id when 'direct' then c.direct_gift_id = p_id else false end
$$;
revoke execute on function public.kudos_open_claim(text, uuid) from public, anon, authenticated;
grant execute on function public.kudos_open_claim(text, uuid) to service_role;

-- Claims an order to buy it: {"claimed": true, "claim": …}, or {"claimed": false, "claim": the one
-- that got there first}. The claimant clicking again keeps their claim. The order's row is locked
-- first, here and in every function below, so of two claims at once exactly one wins.
create or replace function public.kudos_claim_order(p_kind text, p_id uuid, p_actor text, p_actor_person_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.redemptions;
  g public.direct_gifts;
  c public.kudos_order_claims;
  prize_type text;
  actor text := lower(nullif(btrim(coalesce(p_actor, '')), ''));
begin
  if actor is null then
    raise exception 'Who is claiming it is required';
  end if;
  if p_kind = 'request' then
    select * into r from public.redemptions x where x.id = p_id for update;
    if not found then
      raise exception 'Redemption not found';
    end if;
    select z.type into prize_type from public.prizes z where z.id = r.prize_id;
    if prize_type not in ('premium_gift', 'apparel') then
      raise exception 'Only premium gifts and apparel are ordered from the Order queue';
    end if;
    if exists (select 1 from public.gift_orders o where o.redemption_id = r.id) then
      raise exception 'It has already been bought, so there''s nothing to claim';
    end if;
    -- Ordered without its details: a shirt marked ordered before claims existed.
    if r.status not in ('approved', 'ordered') then
      raise exception 'Only approved requests can be claimed (this one is %)', r.status;
    end if;
  elsif p_kind = 'direct' then
    select * into g from public.direct_gifts d where d.id = p_id for update;
    if not found then
      raise exception 'That direct gift doesn''t exist';
    end if;
    if exists (select 1 from public.gift_orders o where o.direct_gift_id = g.id) then
      raise exception 'It has already been bought, so there''s nothing to claim';
    end if;
    if g.status not in ('to_order', 'ordered') then
      raise exception 'It can''t be claimed yet (it''s %)', replace(g.status, '_', ' ');
    end if;
  else
    raise exception 'Unknown kind of order';
  end if;

  select * into c from public.kudos_open_claim(p_kind, p_id);
  if c.id is not null then
    return jsonb_build_object('claimed', c.claimed_by = actor, 'claim', to_jsonb(c));
  end if;
  insert into public.kudos_order_claims (redemption_id, direct_gift_id, claimed_by, claimed_by_person_id)
  values (case when p_kind = 'request' then p_id end, case when p_kind = 'direct' then p_id end, left(actor, 320), p_actor_person_id)
  returning * into c;
  return jsonb_build_object('claimed', true, 'claim', to_jsonb(c));
end;
$$;
revoke execute on function public.kudos_claim_order(text, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.kudos_claim_order(text, uuid, text, uuid) to service_role;

-- Gives a claim back: the claimant, or a full admin (p_actor_is_admin, checked by the server), who
-- says nothing was bought. {"released": false} when there was no open claim.
create or replace function public.kudos_release_order(p_kind text, p_id uuid, p_actor text, p_actor_is_admin boolean, p_nothing_bought boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.kudos_order_claims;
  actor text := lower(nullif(btrim(coalesce(p_actor, '')), ''));
begin
  if actor is null then
    raise exception 'Who is releasing it is required';
  end if;
  if p_nothing_bought is not true then
    raise exception 'Confirm that nothing was bought first';
  end if;
  if p_kind = 'request' then
    perform 1 from public.redemptions x where x.id = p_id for update;
  elsif p_kind = 'direct' then
    perform 1 from public.direct_gifts d where d.id = p_id for update;
  else
    raise exception 'Unknown kind of order';
  end if;
  if not found then
    raise exception 'That order doesn''t exist';
  end if;
  if exists (select 1 from public.gift_orders o where (p_kind = 'request' and o.redemption_id = p_id) or (p_kind = 'direct' and o.direct_gift_id = p_id)) then
    raise exception 'It has already been bought, so it can''t be released';
  end if;
  select * into c from public.kudos_open_claim(p_kind, p_id);
  if c.id is null then
    return jsonb_build_object('released', false);
  end if;
  if c.claimed_by <> actor and p_actor_is_admin is not true then
    raise exception 'Only % or an admin can release it', c.claimed_by using errcode = 'P0001';
  end if;
  update public.kudos_order_claims x set released_at = now(), released_by = left(actor, 320) where x.id = c.id;
  return jsonb_build_object('released', true);
end;
$$;
revoke execute on function public.kudos_release_order(text, uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.kudos_release_order(text, uuid, text, boolean, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Status links
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_status_links (
  id uuid primary key default gen_random_uuid(),
  redemption_id uuid references public.redemptions (id) on delete cascade,
  direct_gift_id uuid references public.direct_gifts (id) on delete cascade,
  -- 32 random bytes, base64url (made by the server). Kept so later DMs carry the same link.
  token text not null check (token ~ '^[A-Za-z0-9_-]{43}$'),
  -- What the public page looks it up by.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (num_nonnulls(redemption_id, direct_gift_id) = 1)
);
create unique index if not exists kudos_status_links_open_redemption_idx on public.kudos_status_links (redemption_id) where revoked_at is null;
create unique index if not exists kudos_status_links_open_gift_idx on public.kudos_status_links (direct_gift_id) where revoked_at is null;
create index if not exists kudos_status_links_redemption_idx on public.kudos_status_links (redemption_id);
create index if not exists kudos_status_links_gift_idx on public.kudos_status_links (direct_gift_id);
comment on table public.kudos_status_links is
  'The private token behind an order''s public status page (/track/<token>). One open link per order; replacing it revokes the old one; it ends 90 days after delivery. Service role only; never logged.';

alter table public.kudos_status_links enable row level security;
revoke all on table public.kudos_status_links from public, anon, authenticated;
grant select, insert, update, delete on table public.kudos_status_links to service_role;
drop policy if exists kudos_status_links_no_access on public.kudos_status_links;
create policy kudos_status_links_no_access on public.kudos_status_links
  for select to authenticated using (false);

-- The order's open link token: the one it has, or p_token as a new one. p_replace revokes the old
-- one first. Null when the order isn't placed yet or was delivered more than 90 days ago.
-- p_person_id: only that recipient's order (null = the server already checked an admin).
create or replace function public.kudos_status_link(p_kind text, p_id uuid, p_token text, p_replace boolean, p_person_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_person uuid;
  v_delivered timestamptz;
  prize_type text;
  existing text;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'That status link can''t be used';
  end if;
  if p_kind = 'request' then
    select x.status, x.person_id, x.delivered_at, z.type into v_status, v_person, v_delivered, prize_type
    from public.redemptions x join public.prizes z on z.id = x.prize_id where x.id = p_id for update of x;
    if prize_type is null or prize_type not in ('premium_gift', 'apparel') then
      return null;
    end if;
  elsif p_kind = 'direct' then
    select d.status, d.person_id, d.delivered_at into v_status, v_person, v_delivered from public.direct_gifts d where d.id = p_id for update;
  end if;
  if v_status is null or v_status not in ('ordered', 'shipped', 'delivered')
     or (p_person_id is not null and v_person is distinct from p_person_id)
     or (v_status = 'delivered' and v_delivered < now() - interval '90 days') then
    return null;
  end if;
  if p_replace then
    update public.kudos_status_links l set revoked_at = now()
    where l.revoked_at is null and case p_kind when 'request' then l.redemption_id = p_id else l.direct_gift_id = p_id end;
  else
    select l.token into existing from public.kudos_status_links l
    where l.revoked_at is null and case p_kind when 'request' then l.redemption_id = p_id else l.direct_gift_id = p_id end;
    if existing is not null then
      return existing;
    end if;
  end if;
  insert into public.kudos_status_links (redemption_id, direct_gift_id, token, token_hash)
  values (
    case when p_kind = 'request' then p_id end, case when p_kind = 'direct' then p_id end,
    p_token, encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  );
  return p_token;
end;
$$;
revoke execute on function public.kudos_status_link(text, uuid, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.kudos_status_link(text, uuid, text, boolean, uuid) to service_role;

-- The first name for the public page, however the name was saved: "Dana Levi", "Levi, Dana",
-- "dana.levi", "dana.levi@…". Never the last name. (firstNameOf() in src/lib/premium/first-name.ts.)
create or replace function public.kudos_first_name(p_name text)
returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  rest text := btrim(split_part(v, ',', 2));
begin
  -- "Levi, Dana" (and "Nguyen, Do"), but not "Dana Levi, RN".
  if rest <> '' and not (btrim(split_part(v, ',', 1)) ~ ' ' and lower(replace(rest, '.', '')) ~ '^(jr|sr|ii|iii|iv|esq|phd|md|do|np|pa|rn|lpn|cna|cpa|mba|msw|lcsw|lnha)$') then
    v := rest;
  else
    v := btrim(split_part(v, ',', 1));
  end if;
  if position(' ' in v) = 0 then
    v := coalesce(substring(split_part(v, '@', 1) from '[^._]+'), v);
  end if;
  return split_part(v, ' ', 1);
end;
$$;
revoke execute on function public.kudos_first_name(text) from public, anon, authenticated;
grant execute on function public.kudos_first_name(text) to service_role;

-- What the public page may show for a token's hash, and nothing else: first name, item, the stage
-- dates and the tracking (a saved link only when kudos_ship_order() checked it). Null for an unknown,
-- revoked or expired link alike.
create or replace function public.kudos_status_by_hash(p_token_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'first_name', public.kudos_first_name(coalesce(nullif(btrim(p.real_name), ''), p.display_name)),
    'item', o.prize_name,
    'ordered_at', o.ordered_at,
    'shipped_at', o.shipped_at,
    'delivered_at', o.delivered_at,
    'tracking_url', case when o.tracking_confirmed then o.tracking_url end,
    'tracking_number', o.tracking_number,
    'tracking_carrier', o.tracking_carrier
  )
  from public.kudos_status_links l
  join lateral (
    select r.person_id, r.prize_name, r.status, r.ordered_at, r.shipped_at, r.delivered_at, r.tracking_url, r.tracking_number, r.tracking_carrier, r.tracking_confirmed
    from public.redemptions r where r.id = l.redemption_id
    union all
    select d.person_id, d.prize_name, d.status, d.ordered_at, d.shipped_at, d.delivered_at, d.tracking_url, d.tracking_number, d.tracking_carrier, d.tracking_confirmed
    from public.direct_gifts d where d.id = l.direct_gift_id
  ) o on true
  join public.people p on p.id = o.person_id
  where l.token_hash = p_token_hash
    and l.revoked_at is null
    and o.status in ('ordered', 'shipped', 'delivered')
    and (o.status <> 'delivered' or o.delivered_at is null or o.delivered_at >= now() - interval '90 days')
$$;
revoke execute on function public.kudos_status_by_hash(text) from public, anon, authenticated;
grant execute on function public.kudos_status_by_hash(text) to service_role;

-- ---------------------------------------------------------------------------
-- 7. One DM per order and stage
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_order_dms (
  id uuid primary key default gen_random_uuid(),
  redemption_id uuid references public.redemptions (id) on delete cascade,
  direct_gift_id uuid references public.direct_gifts (id) on delete cascade,
  stage text not null check (stage in ('ordered', 'shipped', 'delivered')),
  -- The attempt that holds it now (null = due, nobody has taken it yet); only that one may finish it.
  attempt uuid,
  -- When it was last taken, or became due.
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  -- Why the last attempt failed, in words safe to show an admin.
  problem text check (char_length(problem) <= 300),
  check (num_nonnulls(redemption_id, direct_gift_id) = 1),
  unique (redemption_id, stage),
  unique (direct_gift_id, stage)
);
-- (A test database that ran an earlier draft of this file.)
alter table public.kudos_order_dms alter column attempt drop not null, alter column attempt drop default;
comment on table public.kudos_order_dms is
  'The recipient''s Slack DM for each stage of a physical order: at most one per order and stage. Added with the stage itself, claimed for 5 minutes, then sent_at or a problem an admin can retry. Service role only.';

alter table public.kudos_order_dms enable row level security;
revoke all on table public.kudos_order_dms from public, anon, authenticated;
grant select, insert, update, delete on table public.kudos_order_dms to service_role;
drop policy if exists kudos_order_dms_no_access on public.kudos_order_dms;
create policy kudos_order_dms_no_access on public.kudos_order_dms
  for select to authenticated using (false);

-- Takes a stage's DM to send it: an attempt id, or null when the order never reached that stage here,
-- or it was sent, is being sent, or (with p_retry false) failed before. p_retry: an admin's "Send the
-- DM again", only after a failure or when nothing finished it within 5 minutes.
create or replace function public.kudos_claim_order_dm(p_kind text, p_id uuid, p_stage text, p_retry boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt uuid;
begin
  if p_kind not in ('request', 'direct') then
    raise exception 'Unknown kind of order';
  end if;
  update public.kudos_order_dms d set attempt = gen_random_uuid(), claimed_at = now(), problem = null
  where d.stage = p_stage and d.sent_at is null
    and case p_kind when 'request' then d.redemption_id = p_id else d.direct_gift_id = p_id end
    and case when p_retry then d.problem is not null or d.claimed_at < now() - interval '5 minutes' else d.attempt is null end
  returning d.attempt into v_attempt;
  return v_attempt;
end;
$$;
revoke execute on function public.kudos_claim_order_dm(text, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.kudos_claim_order_dm(text, uuid, text, boolean) to service_role;

-- How an attempt ended (p_problem null = sent). An older attempt can't overwrite a newer one.
create or replace function public.kudos_finish_order_dm(p_attempt uuid, p_problem text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.kudos_order_dms d set
    sent_at = case when p_problem is null then now() end,
    problem = left(p_problem, 300)
  where d.attempt = p_attempt and d.sent_at is null;
  return found;
end;
$$;
revoke execute on function public.kudos_finish_order_dm(uuid, text) from public, anon, authenticated;
grant execute on function public.kudos_finish_order_dm(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- The status machine: the same signature and rules, plus what things we ship need
-- ---------------------------------------------------------------------------

-- As in 20261110000200, and for premium gifts and apparel: ordered needs the claimed purchase
-- (gift_orders with its store), shipped needs that and the carrier with a number or link, delivered comes
-- only after shipped, and nothing claimed can be declined. So no other page, button or function can
-- skip a step. Each of those stages adds its DM (kudos_order_dms) in the same transaction.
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

  if prize_type in ('premium_gift', 'apparel') then
    if p_to = 'declined' and exists (select 1 from public.kudos_order_claims c where c.redemption_id = r.id and c.released_at is null) then
      raise exception 'Someone is buying it (it''s claimed in the Order queue), so it can''t be declined until they release it';
    end if;
    if p_to = 'ordered' and not exists (
      select 1 from public.gift_orders o
      join public.kudos_order_claims c on c.redemption_id = o.redemption_id and c.released_at is null
      where o.redemption_id = r.id and o.retailer is not null
    ) then
      raise exception 'Claim it in the Order queue, then record the purchase there';
    end if;
    if p_to = 'shipped' and (
      r.tracking_carrier is null
      or (r.tracking_url is null and r.tracking_number is null)
      or not exists (select 1 from public.gift_orders o where o.redemption_id = r.id)
    ) then
      raise exception 'Mark it shipped in the Order queue, with the carrier and the tracking';
    end if;
    if p_to = 'delivered' and r.status <> 'shipped' then
      raise exception 'Mark it shipped (with the tracking) first';
    end if;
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
    -- (Tracking for things we ship comes only from kudos_ship_order(), which checks it.)
    tracking_url = case when prize_type in ('premium_gift', 'apparel') then x.tracking_url
      else coalesce(nullif(btrim(coalesce(p_tracking_url, '')), ''), x.tracking_url) end,
    admin_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), x.admin_note),
    provider_ref = coalesce(nullif(btrim(coalesce(p_provider_ref, '')), ''), x.provider_ref),
    updated_at = now()
  where x.id = r.id
  returning * into r;

  -- Its DM is due from this moment, whatever happens to the server that sends it.
  if prize_type in ('premium_gift', 'apparel') and p_to in ('ordered', 'shipped', 'delivered') then
    insert into public.kudos_order_dms (redemption_id, stage) values (r.id, p_to) on conflict do nothing;
  end if;

  return r;
end;
$$;
revoke execute on function public.transition_redemption(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.transition_redemption(uuid, text, text, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Buying and shipping, for requests and direct gifts alike
-- ---------------------------------------------------------------------------

-- The claimant bought it: the store used, the order number and what it cost (tax and shipping in),
-- saved together; it becomes ordered (a request's points are spent once) and its status link is made.
-- The price is compared with what the points are worth at 10 points = $1: the points this request
-- cost, or for a direct gift the gift's points now (its sale points while a sale is on). Over it,
-- nothing is saved until p_over_price_ok says the buyer saw the warning.
-- {"recorded": false, "over_cents": n, …} = over and not acknowledged;
-- {"recorded": false, "order": …} = it was bought before (that order stays).
create or replace function public.kudos_record_purchase(
  p_kind text,
  p_id uuid,
  p_retailer text,
  p_order_number text,
  p_actual_paid_cents integer,
  p_over_price_ok boolean,
  p_token text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.redemptions;
  g public.direct_gifts;
  z public.prizes;
  c public.kudos_order_claims;
  ord public.gift_orders;
  number text := nullif(btrim(coalesce(p_order_number, '')), '');
  store text := nullif(btrim(coalesce(p_retailer, '')), '');
  actor text := lower(nullif(btrim(coalesce(p_actor, '')), ''));
  v_value integer;
  placed boolean := false;
begin
  if actor is null then
    raise exception 'Who placed the order is required';
  end if;
  if store is null or char_length(store) > 120 then
    raise exception 'Enter the store you bought it from (up to 120 characters)';
  end if;
  if number is null or char_length(number) > 120 then
    raise exception 'Enter the order number (up to 120 characters)';
  end if;
  if p_actual_paid_cents is null or p_actual_paid_cents < 0 or p_actual_paid_cents > 100000000 then
    raise exception 'Enter what you paid, like 37.45';
  end if;

  if p_kind = 'request' then
    select * into r from public.redemptions x where x.id = p_id for update;
    if not found then
      raise exception 'Redemption not found';
    end if;
    select * into z from public.prizes q where q.id = r.prize_id;
    if z.type not in ('premium_gift', 'apparel') then
      raise exception 'Only premium gifts and apparel are ordered from the Order queue';
    end if;
    v_value := r.points * 10;
  elsif p_kind = 'direct' then
    select * into g from public.direct_gifts d where d.id = p_id for update;
    if not found then
      raise exception 'That direct gift doesn''t exist';
    end if;
    select * into z from public.prizes q where q.id = g.prize_id;
    v_value := 10 * case
      when z.sale_point_cost is not null and (z.sale_ends_at is null or z.sale_ends_at > now()) then z.sale_point_cost
      else z.point_cost end;
  else
    raise exception 'Unknown kind of order';
  end if;

  -- One purchase per order: a second one never replaces it.
  select * into ord from public.gift_orders o
  where case p_kind when 'request' then o.redemption_id = p_id else o.direct_gift_id = p_id end;
  if found then
    return jsonb_build_object('ordered', false, 'recorded', false, 'order', to_jsonb(ord), 'row', case p_kind when 'request' then to_jsonb(r) else to_jsonb(g) end);
  end if;
  if p_kind = 'request' and r.status not in ('approved', 'ordered') then
    raise exception 'Only approved requests can be ordered (this one is %)', r.status;
  end if;
  if p_kind = 'direct' and g.status not in ('to_order', 'ordered') then
    raise exception 'It can''t be ordered yet (it''s %)', replace(g.status, '_', ' ');
  end if;

  select * into c from public.kudos_open_claim(p_kind, p_id);
  if c.id is null then
    raise exception 'Claim it first, so nobody else buys it too';
  end if;
  if c.claimed_by <> actor then
    raise exception '% claimed it, so only they can record the purchase', c.claimed_by;
  end if;

  if v_value is not null and p_actual_paid_cents > v_value and p_over_price_ok is not true then
    return jsonb_build_object('ordered', false, 'recorded', false, 'over_cents', p_actual_paid_cents - v_value, 'value_cents', v_value,
      'row', case p_kind when 'request' then to_jsonb(r) else to_jsonb(g) end);
  end if;

  insert into public.gift_orders (redemption_id, direct_gift_id, retailer, order_number, actual_paid_cents, points_value_cents, over_price_ack_by, ordered_by)
  values (
    case when p_kind = 'request' then p_id end, case when p_kind = 'direct' then p_id end, store, number, p_actual_paid_cents, v_value,
    case when v_value is not null and p_actual_paid_cents > v_value then left(actor, 320) end, left(actor, 320)
  )
  returning * into ord;

  if p_kind = 'request' and r.status = 'approved' then
    r := public.transition_redemption(r.id, 'ordered', actor, null, null, null, null);
    placed := true;
  elsif p_kind = 'direct' and g.status = 'to_order' then
    update public.direct_gifts d set status = 'ordered', ordered_at = now() where d.id = g.id returning * into g;
    insert into public.kudos_order_dms (direct_gift_id, stage) values (g.id, 'ordered') on conflict do nothing;
    placed := true;
  end if;
  perform public.kudos_status_link(p_kind, p_id, p_token, false);

  return jsonb_build_object('ordered', placed, 'recorded', true, 'order', to_jsonb(ord), 'row', case p_kind when 'request' then to_jsonb(r) else to_jsonb(g) end);
end;
$$;
revoke execute on function public.kudos_record_purchase(text, uuid, text, text, integer, boolean, text, text) from public, anon, authenticated;
grant execute on function public.kudos_record_purchase(text, uuid, text, text, integer, boolean, text, text) to service_role;

-- Whether a link is an Amazon page only its buyer can open, or has an Amazon order number in it: the
-- same rule as isPrivateAmazonLink() in src/lib/premium/amazon.ts.
create or replace function public.kudos_private_amazon_link(p_url text)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  host text := rtrim(lower(coalesce(substring(p_url from '^https?://(?:[^/?#\\]*@)?([^/?#:\\]+)'), '')), '.');
  rest text := replace(replace(regexp_replace(coalesce(p_url, ''), '#.*$', ''), '%2D', '-'), '%2d', '-');
begin
  rest := regexp_replace(rest, '^https?://[^/?\\]*', '');
  if host ~ '^(.+\.)?(amzn\.[a-z]+|a\.co)$' or host = 'track.amazon.com' then
    return rest ~ '\d{3}-\d{7}-\d{7}' or rest ~* '[?&]order_?id=';
  end if;
  return host ~ '^(.+\.)?amazon\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$'
    and (rest ~ '\d{3}-\d{7}-\d{7}' or rest ~* '[?&]order_?id=' or rest !~* 'share');
end;
$$;
revoke execute on function public.kudos_private_amazon_link(text) from public, anon, authenticated;
grant execute on function public.kudos_private_amazon_link(text) to service_role;

-- Shipped, or the tracking corrected on a shipped order. The carrier, number and link are saved as
-- one set: what was there before is replaced, never mixed. USPS, UPS and FedEx need a number or a
-- link; Amazon and Other a link anyone can open. A link with the store's order number in it is
-- refused, and so is a private Amazon page (the status page is public). {"shipped": true when this
-- call moved it}.
create or replace function public.kudos_ship_order(p_kind text, p_id uuid, p_carrier text, p_tracking_number text, p_tracking_url text, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.redemptions;
  g public.direct_gifts;
  ord public.gift_orders;
  v_status text;
  url text := nullif(btrim(coalesce(p_tracking_url, '')), '');
  num text := nullif(btrim(coalesce(p_tracking_number, '')), '');
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
  moved boolean := false;
begin
  if actor is null then
    raise exception 'Who shipped it is required';
  end if;
  if p_carrier is null or p_carrier not in ('USPS', 'UPS', 'FedEx', 'Amazon', 'Other') then
    raise exception 'Pick the carrier';
  end if;
  if p_carrier in ('Amazon', 'Other') and url is null then
    raise exception 'Add a tracking link anyone can open';
  end if;
  if url is null and num is null then
    raise exception 'Add a tracking number or a tracking link';
  end if;
  if url is not null and (char_length(url) > 1000 or url !~ '^https://[^[:space:]]+$') then
    raise exception 'The tracking link must start with https://';
  end if;
  if public.kudos_private_amazon_link(url) then
    raise exception 'That''s a private Amazon page only the buyer can open. Use Amazon''s “Share tracking” link';
  end if;
  if num is not null and num !~ '^[A-Za-z0-9 -]{4,60}$' then
    raise exception 'A tracking number has only letters, digits, spaces and dashes (4 to 60)';
  end if;

  if p_kind = 'request' then
    select * into r from public.redemptions x where x.id = p_id for update;
    v_status := r.status;
  elsif p_kind = 'direct' then
    select * into g from public.direct_gifts d where d.id = p_id for update;
    v_status := g.status;
  else
    raise exception 'Unknown kind of order';
  end if;
  if v_status is null then
    raise exception 'That order doesn''t exist';
  end if;
  if p_kind = 'request' and not exists (select 1 from public.prizes z where z.id = r.prize_id and z.type in ('premium_gift', 'apparel')) then
    raise exception 'Only premium gifts and apparel are ordered from the Order queue';
  end if;
  select * into ord from public.gift_orders o
  where case p_kind when 'request' then o.redemption_id = p_id else o.direct_gift_id = p_id end;
  -- (An older shirt can be shipped with no purchase saved; its tracking can still be corrected.)
  if not found and v_status = 'ordered' then
    raise exception 'Record the purchase first (the store, the order number and what you paid)';
  end if;
  if v_status not in ('ordered', 'shipped') then
    raise exception 'Only ordered gifts can be marked shipped (this one is %)', replace(v_status, '_', ' ');
  end if;
  if (char_length(btrim(ord.order_number)) >= 5 and strpos(lower(coalesce(url, '')), lower(btrim(ord.order_number))) > 0)
     or lower(coalesce(num, '')) = lower(btrim(ord.order_number)) then
    raise exception 'That has the store''s order number in it. Use the shipment''s own tracking, which anyone can open';
  end if;

  if p_kind = 'request' then
    update public.redemptions x set tracking_carrier = p_carrier, tracking_number = num, tracking_url = url, tracking_confirmed = true, updated_at = now()
    where x.id = r.id returning * into r;
    if v_status = 'ordered' then
      r := public.transition_redemption(r.id, 'shipped', actor, null, null, null, null);
      moved := true;
    end if;
    return jsonb_build_object('shipped', moved, 'row', to_jsonb(r));
  end if;
  update public.direct_gifts d set
    status = 'shipped', shipped_at = coalesce(d.shipped_at, now()),
    tracking_carrier = p_carrier, tracking_number = num, tracking_url = url, tracking_confirmed = true
  where d.id = g.id returning * into g;
  if v_status = 'ordered' then
    insert into public.kudos_order_dms (direct_gift_id, stage) values (g.id, 'shipped') on conflict do nothing;
  end if;
  return jsonb_build_object('shipped', v_status = 'ordered', 'row', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_ship_order(text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_ship_order(text, uuid, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 8. The older ways in: closed
-- ---------------------------------------------------------------------------

create or replace function public.kudos_record_gift_order(p_redemption_id uuid, p_order_number text, p_actual_paid_cents integer, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Reload the Order queue: an order is claimed first, then its purchase is recorded';
end;
$$;
revoke execute on function public.kudos_record_gift_order(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.kudos_record_gift_order(uuid, text, integer, text) to service_role;

create or replace function public.kudos_record_direct_gift_order(p_gift_id uuid, p_order_number text, p_actual_paid_cents integer, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Reload the Order queue: an order is claimed first, then its purchase is recorded';
end;
$$;
revoke execute on function public.kudos_record_direct_gift_order(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.kudos_record_direct_gift_order(uuid, text, integer, text) to service_role;

create or replace function public.kudos_ship_gift(p_redemption_id uuid, p_tracking_url text, p_tracking_number text, p_tracking_carrier text, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Reload the Order queue to add the tracking';
end;
$$;
revoke execute on function public.kudos_ship_gift(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_ship_gift(uuid, text, text, text, text) to service_role;

create or replace function public.kudos_ship_direct_gift(p_gift_id uuid, p_tracking_url text, p_tracking_number text, p_tracking_carrier text, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Reload the Order queue to add the tracking';
end;
$$;
revoke execute on function public.kudos_ship_direct_gift(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_ship_direct_gift(uuid, text, text, text, text) to service_role;

-- The first checkout functions (the app has used kudos_request_redemption() since 20261119000300)
-- can't make an order for something we ship: they don't know the delivery details. A trigger, so
-- their long bodies stay as they are. Rows added by hand or by the seed (no API role) aren't affected.
create or replace function public.kudos_redemption_delivery_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.ship_validation is null
     and (current_setting('role', true) in ('service_role', 'authenticated', 'anon')
          or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role')
     and exists (select 1 from public.prizes z where z.id = new.prize_id and z.type in ('premium_gift', 'apparel')) then
    raise exception 'A shipping address is required for physical items';
  end if;
  return new;
end;
$$;
revoke execute on function public.kudos_redemption_delivery_guard() from public, anon, authenticated;
drop trigger if exists kudos_redemption_delivery_guard on public.redemptions;
create trigger kudos_redemption_delivery_guard before insert on public.redemptions
  for each row execute function public.kudos_redemption_delivery_guard();

-- ---------------------------------------------------------------------------
-- Direct gifts: the same delivery details, and the claim
-- ---------------------------------------------------------------------------

-- As in 20261125000300 (same signature), with the full delivery details when the admin enters them.
create or replace function public.kudos_create_direct_gift(
  p_person_id uuid,
  p_prize_id uuid,
  p_shipping jsonb,
  p_note text,
  p_actor text,
  p_actor_person_id uuid,
  p_request_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.direct_gifts;
  prize public.prizes;
  ship jsonb;
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
begin
  if actor is null then
    raise exception 'Who is sending it is required';
  end if;
  if p_request_key is null or p_request_key !~ '^[A-Za-z0-9-]{16,64}$' then
    raise exception 'This form is out of date. Reload the page and try again';
  end if;
  perform 1 from public.people p
  where p.id = p_person_id and p.is_active and not p.is_bot and not p.is_guest
  for no key update;
  if not found then
    raise exception 'Gifts go to active teammates only';
  end if;
  select * into g from public.direct_gifts d where d.request_key = p_request_key;
  if found then
    return jsonb_build_object('created', false, 'gift', to_jsonb(g));
  end if;
  if p_shipping is not null and jsonb_typeof(p_shipping) <> 'null' then
    ship := public.kudos_clean_delivery(p_shipping);
  end if;
  select * into prize from public.prizes z where z.id = p_prize_id;
  if not found or prize.is_archived then
    raise exception 'That gift doesn''t exist anymore';
  end if;
  -- Premium gifts only: apparel would need a size and colour this form doesn't ask for.
  if prize.type <> 'premium_gift' then
    raise exception 'Direct gifts are premium gifts';
  end if;

  insert into public.direct_gifts (
    person_id, prize_id, prize_name, status, sent_by, sent_by_person_id, note, request_key,
    ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postal_code, ship_country, ship_phone,
    ship_no_unit, ship_address_type, ship_business_hours, ship_leave_at, ship_gate_code, ship_validation, address_confirmed_at
  ) values (
    p_person_id, prize.id, prize.name, case when ship is null then 'awaiting_address' else 'to_order' end,
    left(actor, 320), p_actor_person_id, nullif(left(btrim(coalesce(p_note, '')), 500), ''), p_request_key,
    ship ->> 'name', ship ->> 'line1', ship ->> 'line2', ship ->> 'city', ship ->> 'region', ship ->> 'postal_code',
    ship ->> 'country', ship ->> 'phone', (ship ->> 'no_unit')::boolean, ship ->> 'address_type', ship ->> 'business_hours',
    ship ->> 'leave_at', ship ->> 'gate_code', ship ->> 'validation', case when ship is null then null else now() end
  )
  returning * into g;
  return jsonb_build_object('created', true, 'gift', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_create_direct_gift(uuid, uuid, jsonb, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.kudos_create_direct_gift(uuid, uuid, jsonb, text, text, uuid, text) to service_role;

-- The recipient confirms where to ship it, and their saved address with it: saved when they have
-- none, replaced only when they asked (p_save_address), in one transaction. Not while someone is
-- buying it. {"confirmed": false} once it's past that step.
create or replace function public.kudos_confirm_gift_delivery(p_gift_id uuid, p_person_id uuid, p_delivery jsonb, p_save_address boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.direct_gifts;
  ship jsonb;
  c public.kudos_order_claims;
  saved boolean;
begin
  select * into g from public.direct_gifts d where d.id = p_gift_id for update;
  if not found or g.person_id is distinct from p_person_id then
    raise exception 'Only the person it''s for can confirm the address';
  end if;
  if g.status not in ('awaiting_address', 'to_order') then
    return jsonb_build_object('confirmed', false, 'saved', false, 'gift', to_jsonb(g));
  end if;
  select * into c from public.kudos_open_claim('direct', g.id);
  if c.id is not null then
    return jsonb_build_object('confirmed', false, 'saved', false, 'gift', to_jsonb(g));
  end if;
  ship := public.kudos_clean_delivery(p_delivery);
  update public.direct_gifts d set
    status = 'to_order',
    ship_name = ship ->> 'name', ship_line1 = ship ->> 'line1', ship_line2 = ship ->> 'line2', ship_city = ship ->> 'city',
    ship_region = ship ->> 'region', ship_postal_code = ship ->> 'postal_code', ship_country = ship ->> 'country',
    ship_phone = ship ->> 'phone', ship_no_unit = (ship ->> 'no_unit')::boolean, ship_address_type = ship ->> 'address_type',
    ship_business_hours = ship ->> 'business_hours', ship_leave_at = ship ->> 'leave_at', ship_gate_code = ship ->> 'gate_code',
    ship_validation = ship ->> 'validation', address_confirmed_at = now()
  where d.id = g.id
  returning * into g;
  saved := public.kudos_store_address(p_person_id, ship, coalesce(p_save_address, false));
  return jsonb_build_object('confirmed', true, 'saved', saved, 'gift', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_confirm_gift_delivery(uuid, uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.kudos_confirm_gift_delivery(uuid, uuid, jsonb, boolean) to service_role;

-- The earlier version of that step (same signature): the same rules, never replacing a saved address.
create or replace function public.kudos_confirm_direct_gift_address(p_gift_id uuid, p_person_id uuid, p_shipping jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.kudos_confirm_gift_delivery(p_gift_id, p_person_id, p_shipping, false)
$$;
revoke execute on function public.kudos_confirm_direct_gift_address(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_confirm_direct_gift_address(uuid, uuid, jsonb) to service_role;

-- As in 20261125000300 (same signature): delivered only once it shipped, and never cancelled while
-- someone is buying it.
create or replace function public.kudos_finish_direct_gift(p_gift_id uuid, p_to text, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.direct_gifts;
  c public.kudos_order_claims;
begin
  if nullif(btrim(coalesce(p_actor, '')), '') is null then
    raise exception 'Who is acting is required';
  end if;
  if p_to is null or p_to not in ('delivered', 'cancelled') then
    raise exception 'Mark it delivered or cancel it';
  end if;
  select * into g from public.direct_gifts d where d.id = p_gift_id for update;
  if not found then
    raise exception 'That direct gift doesn''t exist';
  end if;
  if g.status = p_to then
    return jsonb_build_object('changed', false, 'gift', to_jsonb(g));
  end if;
  if p_to = 'delivered' and g.status <> 'shipped' then
    raise exception 'Mark it shipped (with the tracking) first';
  end if;
  if p_to = 'cancelled' then
    if g.status not in ('awaiting_address', 'to_order') then
      raise exception 'It''s already ordered, so it can''t be cancelled here';
    end if;
    select * into c from public.kudos_open_claim('direct', g.id);
    if c.id is not null then
      raise exception '% is buying it (it''s claimed), so it can''t be cancelled until they release it', c.claimed_by;
    end if;
  end if;
  update public.direct_gifts d set
    status = p_to,
    delivered_at = case when p_to = 'delivered' then now() else d.delivered_at end,
    cancelled_at = case when p_to = 'cancelled' then now() else d.cancelled_at end
  where d.id = g.id
  returning * into g;
  if p_to = 'delivered' then
    insert into public.kudos_order_dms (direct_gift_id, stage) values (g.id, 'delivered') on conflict do nothing;
  end if;
  return jsonb_build_object('changed', true, 'gift', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_finish_direct_gift(uuid, text, text) from public, anon, authenticated;
grant execute on function public.kudos_finish_direct_gift(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- The checkout: the full delivery details, and the saved address in the same transaction
-- ---------------------------------------------------------------------------

-- As in 20261125000100 (same signature and rules); only the address part changed.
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

  -- The same checkout sent again: give back the redemption it already made.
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
  if prize.stock_hidden then
    raise exception 'That gift is out of stock right now';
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
  elsif prize.type = 'premium_gift' then
    if p_denomination_id is not null or p_variant_id is not null or p_amount is not null then
      raise exception 'This gift has no options to pick';
    end if;
    -- Priced here, never by the client: the sale points while the sale is on, else the regular points.
    if prize.sale_point_cost is not null and (prize.sale_ends_at is null or prize.sale_ends_at > now()) then
      cost := prize.sale_point_cost;
    else
      cost := prize.point_cost;
    end if;
    label := null;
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

  -- Physical items ship: apparel and premium gifts need the full delivery details.
  if prize.type in ('apparel', 'premium_gift') then
    ship := public.kudos_clean_delivery(p_shipping);
  end if;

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
    raise exception 'Not enough points: % available, % needed', available, cost;
  end if;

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
    ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postal_code, ship_country, ship_phone,
    ship_no_unit, ship_address_type, ship_business_hours, ship_leave_at, ship_gate_code, ship_validation
  ) values (
    p_person_id, prize.id, denom.id, variant.id, prize.name, label, cost, reserved, p_request_key,
    v_product_id, v_value_cents, v_currency, v_answers,
    ship ->> 'name', ship ->> 'line1', ship ->> 'line2', ship ->> 'city', ship ->> 'region',
    ship ->> 'postal_code', ship ->> 'country', ship ->> 'phone',
    (ship ->> 'no_unit')::boolean, ship ->> 'address_type', ship ->> 'business_hours', ship ->> 'leave_at', ship ->> 'gate_code', ship ->> 'validation'
  )
  returning * into created;

  insert into public.points_ledger (kind, person_id, amount, redemption_id)
  values ('hold', p_person_id, cost, created.id);

  return jsonb_build_object('created', true, 'redemption', to_jsonb(created));
end;
$$;

revoke all on function public.kudos_request_redemption(uuid, uuid, uuid, uuid, jsonb, text, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_request_redemption(uuid, uuid, uuid, uuid, jsonb, text, numeric, jsonb) to service_role;

-- The app's checkout: kudos_request_redemption() and, for something we ship, the person's saved
-- address in the same transaction: saved when they have none (their first), replaced only when they
-- ticked "Update my saved address" (p_save_address). A repeat of the same checkout saves nothing.
-- Their person row is locked by the call above, so two first orders at once save one address.
-- {"created", "redemption", "address_saved"}.
create or replace function public.kudos_place_redemption(
  p_person_id uuid,
  p_prize_id uuid,
  p_denomination_id uuid,
  p_variant_id uuid,
  p_shipping jsonb,
  p_request_key text,
  p_amount numeric,
  p_answers jsonb,
  p_save_address boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  done jsonb;
  saved boolean := false;
begin
  done := public.kudos_request_redemption(p_person_id, p_prize_id, p_denomination_id, p_variant_id, p_shipping, p_request_key, p_amount, p_answers);
  if (done ->> 'created')::boolean and done -> 'redemption' ->> 'ship_validation' is not null then
    saved := public.kudos_store_address(p_person_id, public.kudos_clean_delivery(p_shipping), coalesce(p_save_address, false));
  end if;
  return done || jsonb_build_object('address_saved', saved);
end;
$$;
revoke execute on function public.kudos_place_redemption(uuid, uuid, uuid, uuid, jsonb, text, numeric, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.kudos_place_redemption(uuid, uuid, uuid, uuid, jsonb, text, numeric, jsonb, boolean) to service_role;
