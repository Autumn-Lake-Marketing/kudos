-- Kudos Phase 2 schema: points, the prize catalogue and redemptions.
--
-- The append-only points_ledger is the source of truth. Balances, monthly allowance used and
-- holds are always derived from it; nothing stores a running balance. Ledger, redemption and
-- stock writes only happen inside the service-role functions in the next migration, so there
-- are no insert/update policies for signed-in users on those tables.
--
-- Every new table has row level security with explicit policies:
--   * members read published prizes (and their options and images), and only their own ledger
--     entries and redemptions (leaderboard totals come from points_leaderboard());
--   * gift-card codes live in their own table, readable only by the requester and admins;
--   * admins read everything and manage the catalogue.

-- ---------------------------------------------------------------------------
-- Settings (single row, admins only, as in Phase 1)
-- ---------------------------------------------------------------------------

alter table public.settings
  -- Master switch. Off = Phase 1 behavior: no shop, balances or pickers; attaching points is refused.
  add column points_enabled boolean not null default true,
  -- Points each person can give per calendar month (resets on the 1st in KUDOS_TIMEZONE, no rollover).
  add column monthly_allowance integer not null default 100 check (monthly_allowance between 0 and 100000),
  -- Amounts offered when giving kudos (0 = no points).
  add column point_options integer[] not null default '{0,10,25,50}'
    check (cardinality(point_options) between 1 and 8 and 0 <= all (point_options) and 100000 >= all (point_options)),
  add column leaderboard_enabled boolean not null default true,
  -- Budget estimate only (not a payment system): 1 point = $0.10 by default.
  add column dollars_per_point numeric(10, 4) not null default 0.10 check (dollars_per_point >= 0),
  -- Where new redemption requests are announced. Null = DM each admin instead.
  add column fulfillment_channel_id text;

-- ---------------------------------------------------------------------------
-- Prize catalogue
-- ---------------------------------------------------------------------------

create table public.prizes (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('custom', 'gift_card', 'apparel', 'donation')),
  category text not null check (category in ('gift_cards', 'apparel', 'experiences', 'give_back')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  -- Gift-card brand, or the charity a donation goes to.
  brand text check (brand is null or char_length(btrim(brand)) between 1 and 120),
  -- Custom, apparel and donation prizes have one cost; gift cards price each denomination.
  point_cost integer check (point_cost is null or point_cost between 1 and 1000000),
  -- Custom prizes only; null = unlimited. Apparel stock is per variant.
  stock integer check (stock is null or stock >= 0),
  -- Shop visibility: published and not archived. Archived prizes keep their history.
  is_published boolean not null default false,
  is_archived boolean not null default false,
  -- Seeded examples are labeled so admins know to edit or archive them.
  is_example boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((type = 'gift_card') = (point_cost is null)),
  check (type = 'custom' or stock is null),
  check (type not in ('gift_card', 'donation') or brand is not null),
  check (
    type = 'custom'
    or category = case type when 'gift_card' then 'gift_cards' when 'apparel' then 'apparel' else 'give_back' end
  )
);
create index prizes_shop_idx on public.prizes (category, sort_order) where is_published and not is_archived;
create trigger prizes_set_updated_at before update on public.prizes
  for each row execute function public.set_updated_at();

-- Gift-card amounts, each with its own point cost. Retired amounts are deactivated, not deleted,
-- so old redemptions keep pointing at them.
create table public.prize_denominations (
  id uuid primary key default gen_random_uuid(),
  prize_id uuid not null references public.prizes (id) on delete cascade,
  -- Face value in US cents (2500 = $25).
  value_cents integer not null check (value_cents between 1 and 100000000),
  point_cost integer not null check (point_cost between 1 and 1000000),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (prize_id, value_cents)
);

-- Apparel / swag: one row per size + color, each with its own stock (never negative).
create table public.prize_variants (
  id uuid primary key default gen_random_uuid(),
  prize_id uuid not null references public.prizes (id) on delete cascade,
  size text not null check (char_length(btrim(size)) between 1 and 40),
  color text not null check (char_length(btrim(color)) between 1 and 40),
  stock integer not null default 0 check (stock >= 0),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (prize_id, size, color)
);
create trigger prize_variants_set_updated_at before update on public.prize_variants
  for each row execute function public.set_updated_at();

-- Photos: an object in the kudos-prize-images Storage bucket (the main path) or an image URL
-- (https, or a path on this site for the generic seed placeholders).
create table public.prize_images (
  id uuid primary key default gen_random_uuid(),
  prize_id uuid not null references public.prizes (id) on delete cascade,
  storage_path text check (char_length(storage_path) <= 300 and storage_path ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]*$'),
  url text check (char_length(url) <= 1000 and url ~ '^(https://[^[:space:]]+|/[^/[:space:]][^[:space:]]*)$'),
  alt text not null default '' check (char_length(alt) <= 200),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  check ((storage_path is null) <> (url is null))
);
create index prize_images_prize_idx on public.prize_images (prize_id, sort_order);
create index prize_images_storage_path_idx on public.prize_images (storage_path) where storage_path is not null;

-- ---------------------------------------------------------------------------
-- Redemptions
-- ---------------------------------------------------------------------------

-- requested -> approved -> ordered -> shipped -> delivered, or declined from requested/approved.
create table public.redemptions (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete restrict,
  prize_id uuid not null references public.prizes (id) on delete restrict,
  denomination_id uuid references public.prize_denominations (id) on delete restrict,
  variant_id uuid references public.prize_variants (id) on delete restrict,
  -- Snapshot at request time, so history reads right even if the prize is edited later.
  prize_name text not null,
  option_label text,
  points integer not null check (points > 0),
  -- Whether the request took a unit of stock (so a decline gives exactly that unit back).
  stock_reserved boolean not null default false,
  status text not null default 'requested'
    check (status in ('requested', 'approved', 'ordered', 'shipped', 'delivered', 'declined')),
  -- Shipping address, physical items only.
  ship_name text check (char_length(ship_name) <= 200),
  ship_line1 text check (char_length(ship_line1) <= 200),
  ship_line2 text check (char_length(ship_line2) <= 200),
  ship_city text check (char_length(ship_city) <= 120),
  ship_region text check (char_length(ship_region) <= 120),
  ship_postal_code text check (char_length(ship_postal_code) <= 40),
  ship_country text check (char_length(ship_country) <= 120),
  ship_phone text check (char_length(ship_phone) <= 40),
  tracking_url text check (char_length(tracking_url) <= 1000 and tracking_url ~ '^https://[^[:space:]]+$'),
  -- Note from the admin to the requester (e.g. why it was declined).
  admin_note text check (char_length(admin_note) <= 1000),
  provider text not null default 'manual' check (provider in ('manual', 'tremendous', 'printful')),
  provider_ref text check (char_length(provider_ref) <= 200),
  requested_at timestamptz not null default now(),
  approved_at timestamptz,
  ordered_at timestamptz,
  shipped_at timestamptz,
  delivered_at timestamptz,
  declined_at timestamptz,
  updated_at timestamptz not null default now(),
  check (ship_line1 is null or (ship_name is not null and ship_city is not null and ship_postal_code is not null and ship_country is not null))
);
create index redemptions_person_idx on public.redemptions (person_id, requested_at desc);
create index redemptions_status_idx on public.redemptions (status, requested_at);

-- Gift-card codes, kept apart from redemptions so nothing that lists redemptions can leak them.
-- Readable by the requester and admins only; never logged, exported or seeded.
create table public.redemption_codes (
  redemption_id uuid primary key references public.redemptions (id) on delete cascade,
  code text not null check (char_length(btrim(code)) between 1 and 500),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Points ledger (append-only)
-- ---------------------------------------------------------------------------

create table public.points_ledger (
  id uuid primary key default gen_random_uuid(),
  -- give: kudos points (uses the giver's monthly allowance, credits the recipient)
  -- hold: points reserved by a redemption request
  -- release: a declined request returns its hold
  -- spend: the hold becomes final when the order is placed
  -- adjust: an admin's manual change (either sign), with a reason
  kind text not null check (kind in ('give', 'hold', 'release', 'spend', 'adjust')),
  -- Whose earned balance the entry is about: the recipient of a give, the requester of a
  -- hold/release/spend, or the person an admin adjusted.
  person_id uuid not null references public.people (id) on delete restrict,
  amount integer not null check (amount <> 0 and (kind = 'adjust' or amount > 0)),
  giver_id uuid references public.people (id) on delete restrict,
  kudos_id uuid references public.kudos (id) on delete restrict,
  redemption_id uuid references public.redemptions (id) on delete restrict,
  reason text check (char_length(reason) <= 500),
  -- Admin email for adjustments and redemption decisions.
  created_by text,
  created_at timestamptz not null default now(),
  check ((kind = 'give') = (giver_id is not null and kudos_id is not null)),
  check (kind <> 'give' or giver_id <> person_id),
  check ((kind in ('hold', 'release', 'spend')) = (redemption_id is not null)),
  check (kind <> 'adjust' or char_length(btrim(coalesce(reason, ''))) >= 3)
);
create index points_ledger_person_idx on public.points_ledger (person_id, created_at);
create index points_ledger_giver_idx on public.points_ledger (giver_id, created_at) where kind = 'give';
create index points_ledger_created_idx on public.points_ledger (created_at);
-- One hold per redemption, and it settles at most once: released (declined) or spent (ordered),
-- never both and never twice. This is what makes a double charge impossible.
create unique index points_ledger_one_hold_idx on public.points_ledger (redemption_id) where kind = 'hold';
create unique index points_ledger_settled_once_idx on public.points_ledger (redemption_id) where kind in ('release', 'spend');

create or replace function public.points_ledger_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'points_ledger is append-only; record an adjust entry instead';
end;
$$;
create trigger points_ledger_no_update before update or delete on public.points_ledger
  for each row execute function public.points_ledger_append_only();
create trigger points_ledger_no_truncate before truncate on public.points_ledger
  for each statement execute function public.points_ledger_append_only();

-- ---------------------------------------------------------------------------
-- Helpers used by policies and the shop
-- ---------------------------------------------------------------------------

-- The directory entry of the signed-in user (active, same verified email), if any.
create or replace function public.my_person_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.people p
  where p.is_active
    and p.email is not null
    and lower(p.email) = public.auth_email()
  limit 1
$$;

-- The non-sensitive points settings everyone in the app needs (settings itself stays admin-only).
create or replace function public.points_config()
returns table (points_enabled boolean, monthly_allowance integer, point_options integer[], leaderboard_enabled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.points_enabled, s.monthly_allowance, s.point_options, s.leaderboard_enabled
  from public.settings s
  where s.id
$$;

revoke execute on function public.my_person_id() from public, anon;
revoke execute on function public.points_config() from public, anon;
grant execute on function public.my_person_id() to authenticated;
grant execute on function public.points_config() to authenticated, service_role;
revoke execute on function public.points_ledger_append_only() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.prizes enable row level security;
alter table public.prize_denominations enable row level security;
alter table public.prize_variants enable row level security;
alter table public.prize_images enable row level security;
alter table public.redemptions enable row level security;
alter table public.redemption_codes enable row level security;
alter table public.points_ledger enable row level security;

-- prizes: members see what's in the shop; admins see and manage everything.
create policy prizes_select on public.prizes
  for select to authenticated
  using (public.is_admin() or (public.is_member() and is_published and not is_archived));
create policy prizes_insert_admins on public.prizes
  for insert to authenticated with check (public.is_admin());
create policy prizes_update_admins on public.prizes
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy prizes_delete_admins on public.prizes
  for delete to authenticated using (public.is_admin());

-- Options and images follow their prize.
create policy prize_denominations_select on public.prize_denominations
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_member() and exists (
      select 1 from public.prizes p where p.id = prize_id and p.is_published and not p.is_archived
    ))
  );
create policy prize_denominations_insert_admins on public.prize_denominations
  for insert to authenticated with check (public.is_admin());
create policy prize_denominations_update_admins on public.prize_denominations
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy prize_denominations_delete_admins on public.prize_denominations
  for delete to authenticated using (public.is_admin());

create policy prize_variants_select on public.prize_variants
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_member() and exists (
      select 1 from public.prizes p where p.id = prize_id and p.is_published and not p.is_archived
    ))
  );
create policy prize_variants_insert_admins on public.prize_variants
  for insert to authenticated with check (public.is_admin());
create policy prize_variants_update_admins on public.prize_variants
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy prize_variants_delete_admins on public.prize_variants
  for delete to authenticated using (public.is_admin());

create policy prize_images_select on public.prize_images
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_member() and exists (
      select 1 from public.prizes p where p.id = prize_id and p.is_published and not p.is_archived
    ))
  );
create policy prize_images_insert_admins on public.prize_images
  for insert to authenticated with check (public.is_admin());
create policy prize_images_update_admins on public.prize_images
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy prize_images_delete_admins on public.prize_images
  for delete to authenticated using (public.is_admin());

-- redemptions: the requester and admins. Writes go through the service-role functions only.
create policy redemptions_select_own_or_admin on public.redemptions
  for select to authenticated
  using (public.is_admin() or person_id = public.my_person_id());

-- redemption_codes: the requester and admins only. Written by transition_redemption().
create policy redemption_codes_select_own_or_admin on public.redemption_codes
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.redemptions r
      where r.id = redemption_id and r.person_id = public.my_person_id()
    )
  );

-- points_ledger: admins see everything; members see only their own entries (points they
-- received or gave, their holds, spends and adjustments). Who gave whom how many points stays
-- private; the leaderboard reads totals through points_leaderboard(). Append-only and written
-- by the service-role functions only.
create policy points_ledger_select on public.points_ledger
  for select to authenticated
  using (
    public.is_admin()
    or person_id = public.my_person_id()
    or giver_id = public.my_person_id()
  );
