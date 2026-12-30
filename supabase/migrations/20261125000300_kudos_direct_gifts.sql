-- Kudos round 1: direct gifts. Repo file only: apply it by hand on staging when Avi says so (see the
-- README), after 20261125000200_kudos_premium_shelf_seed.sql. Additive and safe to run more than
-- once; no existing rows change.
--
-- An admin sends a premium gift straight to a teammate, with no points spent: a
-- direct_gifts row, never a redemption and never a ledger entry (the ledger and the
-- redemptions.points > 0 rule stay exactly as they are). It goes through the same Order queue and
-- spend report as premium gift requests, marked "Direct gift" with the sending admin and a note.
--
--   status: awaiting_address (the recipient was DMed a "Confirm shipping address" button) ->
--           to_order -> ordered -> shipped -> delivered, or cancelled before it's ordered.
--   gift_orders.direct_gift_id: its order number and what we paid (admin-only, as for requests).
--
-- Functions (service role only; the server checks the admin, or the Slack signature and that the
-- Slack user is the recipient, first): kudos_create_direct_gift(), kudos_confirm_direct_gift_address(),
-- kudos_record_direct_gift_order(), kudos_ship_direct_gift(), kudos_finish_direct_gift().
-- Admin-only RLS: admins read; members and anon get nothing (anon has no grant).

create table if not exists public.direct_gifts (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete restrict,
  prize_id uuid not null references public.prizes (id) on delete restrict,
  -- Snapshot when it was sent.
  prize_name text not null check (char_length(btrim(prize_name)) between 1 and 120),
  status text not null default 'awaiting_address'
    check (status in ('awaiting_address', 'to_order', 'ordered', 'shipped', 'delivered', 'cancelled')),
  sent_by text not null check (char_length(btrim(sent_by)) between 1 and 320),
  sent_by_person_id uuid references public.people (id) on delete set null,
  note text check (char_length(note) <= 500),
  -- The form's one-time key: sending the same form twice makes one gift.
  request_key text unique check (request_key ~ '^[A-Za-z0-9-]{16,64}$'),
  ship_name text check (char_length(ship_name) <= 200),
  ship_line1 text check (char_length(ship_line1) <= 200),
  ship_line2 text check (char_length(ship_line2) <= 200),
  ship_city text check (char_length(ship_city) <= 120),
  ship_region text check (char_length(ship_region) <= 120),
  ship_postal_code text check (char_length(ship_postal_code) <= 40),
  ship_country text check (char_length(ship_country) <= 120),
  ship_phone text check (char_length(ship_phone) <= 40),
  tracking_url text check (char_length(tracking_url) <= 1000 and tracking_url ~ '^https://[^[:space:]]+$'),
  tracking_number text check (char_length(tracking_number) <= 120),
  tracking_carrier text check (char_length(tracking_carrier) <= 60),
  created_at timestamptz not null default now(),
  address_confirmed_at timestamptz,
  ordered_at timestamptz,
  shipped_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz not null default now(),
  check (ship_line1 is null or (ship_name is not null and ship_city is not null and ship_postal_code is not null and ship_country is not null)),
  -- Past waiting for an address, it has one.
  check (status in ('awaiting_address', 'cancelled') or ship_line1 is not null)
);
create index if not exists direct_gifts_status_idx on public.direct_gifts (status, created_at);
create index if not exists direct_gifts_person_idx on public.direct_gifts (person_id, created_at desc);
drop trigger if exists direct_gifts_set_updated_at on public.direct_gifts;
create trigger direct_gifts_set_updated_at before update on public.direct_gifts
  for each row execute function public.set_updated_at();

alter table public.direct_gifts enable row level security;
revoke all on table public.direct_gifts from anon;
revoke insert, update, delete, truncate on table public.direct_gifts from authenticated;
drop policy if exists direct_gifts_select_admins on public.direct_gifts;
create policy direct_gifts_select_admins on public.direct_gifts
  for select to authenticated using (public.is_admin());

-- gift_orders: one row per request or per direct gift.
alter table public.gift_orders
  add column if not exists direct_gift_id uuid unique references public.direct_gifts (id) on delete restrict;
alter table public.gift_orders alter column redemption_id drop not null;
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'gift_orders_one_target_check' and conrelid = 'public.gift_orders'::regclass
  ) then
    alter table public.gift_orders
      add constraint gift_orders_one_target_check check (num_nonnulls(redemption_id, direct_gift_id) = 1);
  end if;
end
$$;

-- The address from a jsonb {name, line1, line2, city, region, postal_code, country, phone}, trimmed;
-- null when it isn't complete (the same fields the checkout needs).
create or replace function public.kudos_clean_address(p jsonb)
returns jsonb
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  a jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return null;
  end if;
  a := jsonb_build_object(
    'name', nullif(btrim(p ->> 'name'), ''),
    'line1', nullif(btrim(p ->> 'line1'), ''),
    'line2', nullif(btrim(p ->> 'line2'), ''),
    'city', nullif(btrim(p ->> 'city'), ''),
    'region', nullif(btrim(p ->> 'region'), ''),
    'postal_code', nullif(btrim(p ->> 'postal_code'), ''),
    'country', nullif(btrim(p ->> 'country'), ''),
    'phone', nullif(btrim(p ->> 'phone'), '')
  );
  if a ->> 'name' is null or a ->> 'line1' is null or a ->> 'city' is null
     or a ->> 'postal_code' is null or a ->> 'country' is null or a ->> 'phone' is null then
    return null;
  end if;
  return a;
end;
$$;
revoke execute on function public.kudos_clean_address(jsonb) from public, anon, authenticated;
grant execute on function public.kudos_clean_address(jsonb) to service_role;

-- {"created": true|false, "gift": …}. With a complete address it's ready to order; without one it
-- waits for the recipient to confirm theirs. The same request key again returns the first gift.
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
  ship jsonb := public.kudos_clean_address(p_shipping);
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
begin
  if actor is null then
    raise exception 'Who is sending it is required';
  end if;
  if p_request_key is null or p_request_key !~ '^[A-Za-z0-9-]{16,64}$' then
    raise exception 'This form is out of date. Reload the page and try again';
  end if;
  if p_shipping is not null and ship is null then
    raise exception 'Fill in the whole address (name, street, city, postal code, country and phone), or ask them in Slack';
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
    ship_name, ship_line1, ship_line2, ship_city, ship_region, ship_postal_code, ship_country, ship_phone, address_confirmed_at
  ) values (
    p_person_id, prize.id, prize.name, case when ship is null then 'awaiting_address' else 'to_order' end,
    left(actor, 320), p_actor_person_id, nullif(left(btrim(coalesce(p_note, '')), 500), ''), p_request_key,
    ship ->> 'name', ship ->> 'line1', ship ->> 'line2', ship ->> 'city', ship ->> 'region', ship ->> 'postal_code',
    ship ->> 'country', ship ->> 'phone', case when ship is null then null else now() end
  )
  returning * into g;
  return jsonb_build_object('created', true, 'gift', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_create_direct_gift(uuid, uuid, jsonb, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.kudos_create_direct_gift(uuid, uuid, jsonb, text, text, uuid, text) to service_role;

-- The recipient confirms where to ship it (Slack modal, after the signature check; the server
-- passes the person matched from the Slack user). {"confirmed": false} once it's past that step.
create or replace function public.kudos_confirm_direct_gift_address(p_gift_id uuid, p_person_id uuid, p_shipping jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.direct_gifts;
  ship jsonb := public.kudos_clean_address(p_shipping);
begin
  select * into g from public.direct_gifts d where d.id = p_gift_id for update;
  if not found or g.person_id is distinct from p_person_id then
    raise exception 'Only the person it''s for can confirm the address';
  end if;
  if g.status not in ('awaiting_address', 'to_order') then
    return jsonb_build_object('confirmed', false, 'gift', to_jsonb(g));
  end if;
  if ship is null then
    raise exception 'Fill in the whole address (name, street, city, postal code, country and phone)';
  end if;
  update public.direct_gifts d set
    status = 'to_order',
    ship_name = ship ->> 'name', ship_line1 = ship ->> 'line1', ship_line2 = ship ->> 'line2', ship_city = ship ->> 'city',
    ship_region = ship ->> 'region', ship_postal_code = ship ->> 'postal_code', ship_country = ship ->> 'country',
    ship_phone = ship ->> 'phone', address_confirmed_at = now()
  where d.id = g.id
  returning * into g;
  return jsonb_build_object('confirmed', true, 'gift', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_confirm_direct_gift_address(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_confirm_direct_gift_address(uuid, uuid, jsonb) to service_role;

-- Ordered: the order number and what we paid. to_order -> ordered; a gift that already has its
-- order keeps it ({"ordered": false, "order": the first one}).
create or replace function public.kudos_record_direct_gift_order(p_gift_id uuid, p_order_number text, p_actual_paid_cents integer, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.direct_gifts;
  ord public.gift_orders;
  number text := nullif(btrim(coalesce(p_order_number, '')), '');
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
  placed boolean := false;
begin
  if actor is null then
    raise exception 'Who placed the order is required';
  end if;
  if number is null or char_length(number) > 120 then
    raise exception 'Enter the order number (up to 120 characters)';
  end if;
  if p_actual_paid_cents is null or p_actual_paid_cents < 0 or p_actual_paid_cents > 100000000 then
    raise exception 'Enter what you paid, like 37.45';
  end if;
  select * into g from public.direct_gifts d where d.id = p_gift_id for update;
  if not found then
    raise exception 'That direct gift doesn''t exist';
  end if;
  if g.status not in ('to_order', 'ordered', 'shipped', 'delivered') then
    raise exception 'It can''t be ordered yet (it''s %)', replace(g.status, '_', ' ');
  end if;
  -- One order per gift: a second "Mark ordered" never replaces the first.
  select * into ord from public.gift_orders o where o.direct_gift_id = g.id;
  if found then
    return jsonb_build_object('ordered', false, 'recorded', false, 'gift', to_jsonb(g), 'order', to_jsonb(ord));
  end if;
  insert into public.gift_orders (direct_gift_id, order_number, actual_paid_cents, ordered_by)
  values (g.id, number, p_actual_paid_cents, left(actor, 320))
  returning * into ord;
  if g.status = 'to_order' then
    update public.direct_gifts d set status = 'ordered', ordered_at = now() where d.id = g.id returning * into g;
    placed := true;
  end if;
  return jsonb_build_object('ordered', placed, 'recorded', true, 'gift', to_jsonb(g), 'order', to_jsonb(ord));
end;
$$;
revoke execute on function public.kudos_record_direct_gift_order(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.kudos_record_direct_gift_order(uuid, text, integer, text) to service_role;

-- Shipped with tracking: ordered -> shipped; shipped only corrects the tracking.
create or replace function public.kudos_ship_direct_gift(p_gift_id uuid, p_tracking_url text, p_tracking_number text, p_tracking_carrier text, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.direct_gifts;
  url text := nullif(btrim(coalesce(p_tracking_url, '')), '');
  num text := nullif(btrim(coalesce(p_tracking_number, '')), '');
  carrier text := nullif(btrim(coalesce(p_tracking_carrier, '')), '');
  moved boolean := false;
begin
  if nullif(btrim(coalesce(p_actor, '')), '') is null then
    raise exception 'Who shipped it is required';
  end if;
  if url is null and num is null then
    raise exception 'Add a tracking link or a tracking number';
  end if;
  if url is not null and (char_length(url) > 1000 or url !~ '^https://[^[:space:]]+$') then
    raise exception 'The tracking link must start with https://';
  end if;
  if char_length(num) > 120 or char_length(carrier) > 60 then
    raise exception 'Keep the tracking number under 120 characters and the carrier under 60';
  end if;
  select * into g from public.direct_gifts d where d.id = p_gift_id for update;
  if not found then
    raise exception 'That direct gift doesn''t exist';
  end if;
  if g.status = 'ordered' then
    moved := true;
  elsif g.status <> 'shipped' then
    raise exception 'Only ordered gifts can be marked shipped (this one is %)', replace(g.status, '_', ' ');
  end if;
  update public.direct_gifts d set
    status = 'shipped',
    shipped_at = coalesce(d.shipped_at, now()),
    tracking_url = coalesce(url, d.tracking_url),
    tracking_number = coalesce(num, d.tracking_number),
    tracking_carrier = coalesce(carrier, d.tracking_carrier)
  where d.id = g.id
  returning * into g;
  return jsonb_build_object('shipped', moved, 'gift', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_ship_direct_gift(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_ship_direct_gift(uuid, text, text, text, text) to service_role;

-- Delivered (from ordered or shipped), or cancelled (before it's ordered). {"changed": false} when
-- it's already there.
create or replace function public.kudos_finish_direct_gift(p_gift_id uuid, p_to text, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.direct_gifts;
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
  if p_to = 'delivered' and g.status not in ('ordered', 'shipped') then
    raise exception 'Only ordered or shipped gifts can be marked delivered (this one is %)', replace(g.status, '_', ' ');
  end if;
  if p_to = 'cancelled' and g.status not in ('awaiting_address', 'to_order') then
    raise exception 'It''s already ordered, so it can''t be cancelled here';
  end if;
  update public.direct_gifts d set
    status = p_to,
    delivered_at = case when p_to = 'delivered' then now() else d.delivered_at end,
    cancelled_at = case when p_to = 'cancelled' then now() else d.cancelled_at end
  where d.id = g.id
  returning * into g;
  return jsonb_build_object('changed', true, 'gift', to_jsonb(g));
end;
$$;
revoke execute on function public.kudos_finish_direct_gift(uuid, text, text) from public, anon, authenticated;
grant execute on function public.kudos_finish_direct_gift(uuid, text, text) to service_role;
