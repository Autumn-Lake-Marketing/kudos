-- Kudos round 1: the premium gift shelf. Repo file only: apply it by hand on staging when Avi says
-- so (see the README), after 20261123000100_kudos_super_give.sql. Additive and safe to run more than
-- once; no existing rows change.
--
--   1. prizes: type 'premium_gift' (category 'premium_gifts'), a sale (sale_point_cost, optional
--      sale_ends_at; active while the end is null or in the future) and stock_hidden (set by a
--      price check that finds it out of stock or discontinued: hidden from the shop, not archived).
--      Members can't read a stock-hidden prize at all (the four shop policies).
--   2. prize_sourcing: the admin-only buying data, one row per premium gift (buy URL, supplier,
--      regular / current cost in cents, price source, stock status, on-sale flag, last checked,
--      the old rewards platform's coin price for the savings report, notes, the reason the points were overridden).
--   3. prize_price_checks: append-only price history (admin or bot).
--   4. prize_price_reviews: a price check that would change the points (or moves the regular price
--      more than settings.price_review_threshold_pct) waits here for an admin; points never change
--      on their own.
--   5. gift_orders: the admin-only order details of a premium gift (order number, actual paid in
--      cents). redemptions gets tracking_number / tracking_carrier (the member sees those).
--   6. settings.premium_markup (default 1.07) and settings.price_review_threshold_pct (default 10):
--      super admins and owners only (settings_giving_guard).
--   7. Functions (service role only, called by the server after assertAdmin()):
--      kudos_points_for_cost()       the points rule (integers only)
--      kudos_record_price_check()    history row + sourcing update + stock hide + review
--      kudos_decide_price_review()   accept (new points) or dismiss, under a row lock
--      kudos_record_gift_order()     order number + actual paid; approved -> ordered (spend once)
--      kudos_ship_gift()             tracking; ordered -> shipped
--      kudos_set_gift_points()       an admin's points (+ reason), superseding a waiting review
--      kudos_set_regular_cost()      an admin's regular cost, superseding a waiting review
--      kudos_request_redemption()    same signature: premium gifts need an address and are priced
--                                    here at the active sale points or the regular points
--
-- Every new table has row level security: admins (is_admin()) read and write the admin-only tables,
-- members and anonymous visitors get nothing (and anon has no grant at all).

-- ---------------------------------------------------------------------------
-- 1. prizes: premium gifts, sales, stock hide
-- ---------------------------------------------------------------------------

alter table public.prizes
  add column if not exists sale_point_cost integer,
  add column if not exists sale_ends_at timestamptz,
  add column if not exists stock_hidden boolean not null default false;

comment on column public.prizes.sale_point_cost is
  'Premium gifts: the sale price in points (active while sale_ends_at is null or in the future).';
comment on column public.prizes.stock_hidden is
  'Hidden from the shop because a price check found it out of stock or discontinued (not archived).';

do $$
declare
  c record;
begin
  -- The first migration's type and category checks don't know premium gifts. Its table-level
  -- type -> category rule has a name Postgres picked, so it's found by what it says.
  alter table public.prizes drop constraint if exists prizes_type_check;
  alter table public.prizes drop constraint if exists prizes_category_check;
  alter table public.prizes drop constraint if exists prizes_type_category_check;
  for c in
    select x.conname from pg_catalog.pg_constraint x
    where x.conrelid = 'public.prizes'::regclass
      and x.contype = 'c'
      and pg_catalog.pg_get_constraintdef(x.oid) ilike '%give_back%'
  loop
    execute pg_catalog.format('alter table public.prizes drop constraint %I', c.conname);
  end loop;
  alter table public.prizes drop constraint if exists prizes_sale_check;
end
$$;

alter table public.prizes
  add constraint prizes_type_check check (type in ('custom', 'gift_card', 'apparel', 'donation', 'premium_gift')),
  add constraint prizes_category_check check (category in ('gift_cards', 'apparel', 'experiences', 'give_back', 'premium_gifts')),
  add constraint prizes_type_category_check check (
    (type = 'custom' and category in ('gift_cards', 'apparel', 'experiences', 'give_back'))
    or (type <> 'custom' and category = case type
      when 'gift_card' then 'gift_cards'
      when 'apparel' then 'apparel'
      when 'premium_gift' then 'premium_gifts'
      else 'give_back' end)
  ),
  add constraint prizes_sale_check check (
    (sale_point_cost is null and sale_ends_at is null)
    or (type = 'premium_gift' and sale_point_cost between 1 and 1000000 and sale_point_cost < point_cost)
  );

-- The shop: published, not archived and not hidden for stock. Same rules as before otherwise.
drop policy if exists prizes_select on public.prizes;
create policy prizes_select on public.prizes
  for select to authenticated
  using (public.is_admin() or (public.is_member() and is_published and not is_archived and not stock_hidden));

drop policy if exists prize_denominations_select on public.prize_denominations;
create policy prize_denominations_select on public.prize_denominations
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_member() and exists (
      select 1 from public.prizes p where p.id = prize_id and p.is_published and not p.is_archived and not p.stock_hidden
    ))
  );

drop policy if exists prize_variants_select on public.prize_variants;
create policy prize_variants_select on public.prize_variants
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_member() and exists (
      select 1 from public.prizes p where p.id = prize_id and p.is_published and not p.is_archived and not p.stock_hidden
    ))
  );

drop policy if exists prize_images_select on public.prize_images;
create policy prize_images_select on public.prize_images
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_member() and exists (
      select 1 from public.prizes p where p.id = prize_id and p.is_published and not p.is_archived and not p.stock_hidden
    ))
  );

-- The prize photos in Storage follow the same rule (members read photos of shop prizes only).
drop policy if exists kudos_prize_images_select on storage.objects;
create policy kudos_prize_images_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'kudos-prize-images'
    and (
      public.is_admin()
      or (public.is_member() and exists (
        select 1
        from public.prize_images i
        join public.prizes p on p.id = i.prize_id
        where i.storage_path = objects.name and p.is_published and not p.is_archived and not p.stock_hidden
      ))
    )
  );

-- ---------------------------------------------------------------------------
-- 6. settings: the markup (and the review threshold), super admins only
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists premium_markup numeric(6, 4) not null default 1.07
    check (premium_markup between 1 and 3),
  add column if not exists price_review_threshold_pct integer not null default 10
    check (price_review_threshold_pct between 1 and 100);

comment on column public.settings.premium_markup is
  'Premium gifts: points = ceil_to_5(regular cost x premium_markup / dollars_per_point). Super admins and owners only.';
comment on column public.settings.price_review_threshold_pct is
  'A regular price that moves more than this (percent) goes to an admin review, even when the points stay the same.';

-- The giving columns, the approval mode, the low-balance alert and now the premium markup.
create or replace function public.settings_giving_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  trusted boolean := coalesce((select r.rolsuper or r.rolbypassrls from pg_catalog.pg_roles r where r.rolname = current_user), false);
begin
  if (new.giving_mode, new.giving_enabled_default, new.monthly_allowance, new.allowance_period, new.allowance_reset_at)
       is distinct from
     (old.giving_mode, old.giving_enabled_default, old.monthly_allowance, old.allowance_period, old.allowance_reset_at)
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change point limits or the giving mode' using errcode = '42501';
  end if;
  if new.redemption_approval_mode is distinct from old.redemption_approval_mode
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change how prize requests are approved' using errcode = '42501';
  end if;
  if (new.low_balance_threshold, new.low_balance_alerted_at) is distinct from (old.low_balance_threshold, old.low_balance_alerted_at)
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change the low balance alert' using errcode = '42501';
  end if;
  if (new.premium_markup, new.price_review_threshold_pct) is distinct from (old.premium_markup, old.price_review_threshold_pct)
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change the premium gift markup' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.settings_giving_guard() from public, anon;

drop trigger if exists settings_giving_guard on public.settings;
create trigger settings_giving_guard before update on public.settings
  for each row execute function public.settings_giving_guard();

-- ---------------------------------------------------------------------------
-- 2. prize_sourcing (admin only)
-- ---------------------------------------------------------------------------

create table if not exists public.prize_sourcing (
  prize_id uuid primary key references public.prizes (id) on delete cascade,
  -- The starter shelf's key, so the seed never adds an item twice.
  seed_key text unique check (seed_key ~ '^[a-z0-9-]{1,80}$'),
  buy_url text check (buy_url is null or (char_length(buy_url) <= 1000 and buy_url ~ '^https://[^[:space:]]+$')),
  supplier text check (supplier is null or char_length(btrim(supplier)) between 1 and 120),
  -- What exactly to buy ("MagSlider lid, Black").
  buy_note text check (char_length(buy_note) <= 500),
  tier text check (char_length(tier) <= 40),
  regular_cost_cents integer check (regular_cost_cents is null or regular_cost_cents between 1 and 100000000),
  current_cost_cents integer check (current_cost_cents is null or current_cost_cents between 1 and 100000000),
  price_source text check (char_length(price_source) <= 1000),
  stock_status text not null default 'unknown' check (stock_status in ('in_stock', 'out_of_stock', 'discontinued', 'unknown')),
  on_sale boolean not null default false,
  last_checked_at timestamptz,
  -- What the old rewards platform charged for the same item, in its coins (100 coins = $10), for the savings report.
  compare_coins integer check (compare_coins is null or compare_coins between 1 and 100000000),
  notes text check (char_length(notes) <= 2000),
  -- Why an admin set points other than the suggested ones (null = the suggestion).
  points_override_reason text check (char_length(points_override_reason) <= 500),
  updated_by text check (char_length(updated_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists prize_sourcing_set_updated_at on public.prize_sourcing;
create trigger prize_sourcing_set_updated_at before update on public.prize_sourcing
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. prize_price_checks (admin only, append-only)
-- ---------------------------------------------------------------------------

create table if not exists public.prize_price_checks (
  id uuid primary key default gen_random_uuid(),
  prize_id uuid not null references public.prizes (id) on delete restrict,
  checked_at timestamptz not null default now(),
  -- The price seen (null when there was none to see, e.g. out of stock).
  observed_cents integer check (observed_cents is null or observed_cents between 1 and 100000000),
  -- The regular (not sale) price, when the check saw one.
  regular_cents integer check (regular_cents is null or regular_cents between 1 and 100000000),
  stock_status text not null check (stock_status in ('in_stock', 'out_of_stock', 'discontinued', 'unknown')),
  on_sale boolean not null default false,
  source text check (char_length(source) <= 1000),
  checked_by text not null check (checked_by in ('admin', 'bot')),
  -- The admin's email (or the bot's name).
  actor text check (char_length(actor) <= 320),
  note text check (char_length(note) <= 500)
);
create index if not exists prize_price_checks_prize_idx on public.prize_price_checks (prize_id, checked_at desc);

create or replace function public.kudos_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name;
end;
$$;
revoke execute on function public.kudos_append_only() from public, anon, authenticated;

drop trigger if exists prize_price_checks_append_only on public.prize_price_checks;
create trigger prize_price_checks_append_only before update or delete on public.prize_price_checks
  for each row execute function public.kudos_append_only();
drop trigger if exists prize_price_checks_no_truncate on public.prize_price_checks;
create trigger prize_price_checks_no_truncate before truncate on public.prize_price_checks
  for each statement execute function public.kudos_append_only();

-- ---------------------------------------------------------------------------
-- 4. prize_price_reviews (admin only)
-- ---------------------------------------------------------------------------

create table if not exists public.prize_price_reviews (
  id uuid primary key default gen_random_uuid(),
  prize_id uuid not null references public.prizes (id) on delete restrict,
  price_check_id uuid references public.prize_price_checks (id) on delete restrict,
  old_cost_cents integer check (old_cost_cents is null or old_cost_cents between 1 and 100000000),
  new_cost_cents integer not null check (new_cost_cents between 1 and 100000000),
  old_points integer check (old_points is null or old_points between 1 and 1000000),
  new_points integer not null check (new_points between 1 and 1000000),
  -- superseded: a newer check made a newer review.
  status text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed', 'superseded')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text check (char_length(decided_by) <= 320),
  check ((status in ('accepted', 'dismissed')) = (decided_at is not null))
);
-- At most one waiting review per gift.
create unique index if not exists prize_price_reviews_one_pending_idx on public.prize_price_reviews (prize_id) where status = 'pending';

-- ---------------------------------------------------------------------------
-- 5. gift_orders (admin only) and tracking on redemptions
-- ---------------------------------------------------------------------------

create table if not exists public.gift_orders (
  id uuid primary key default gen_random_uuid(),
  redemption_id uuid unique references public.redemptions (id) on delete restrict,
  order_number text not null check (char_length(btrim(order_number)) between 1 and 120),
  -- What we actually paid (tax and shipping included), in US cents.
  actual_paid_cents integer not null check (actual_paid_cents between 0 and 100000000),
  ordered_by text not null check (char_length(ordered_by) between 1 and 320),
  ordered_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists gift_orders_set_updated_at on public.gift_orders;
create trigger gift_orders_set_updated_at before update on public.gift_orders
  for each row execute function public.set_updated_at();

alter table public.redemptions
  add column if not exists tracking_number text check (char_length(tracking_number) <= 120),
  add column if not exists tracking_carrier text check (char_length(tracking_carrier) <= 60);

-- ---------------------------------------------------------------------------
-- Row level security: admins only, nothing for members or anon
-- ---------------------------------------------------------------------------

alter table public.prize_sourcing enable row level security;
alter table public.prize_price_checks enable row level security;
alter table public.prize_price_reviews enable row level security;
alter table public.gift_orders enable row level security;

revoke all on table public.prize_sourcing from anon;
revoke all on table public.prize_price_checks from anon;
revoke all on table public.prize_price_reviews from anon;
revoke all on table public.gift_orders from anon;
-- Members never delete or truncate these; writes that change state go through the functions.
-- Admins' own writes to the buying details are the form's columns only: the regular cost, the
-- points reason, the current cost and the stock change only in the locked functions.
revoke delete, truncate on table public.prize_sourcing from authenticated;
revoke insert, update on table public.prize_sourcing from authenticated;
grant insert (prize_id, buy_url, supplier, buy_note, tier, compare_coins, notes, updated_by) on table public.prize_sourcing to authenticated;
grant update (prize_id, buy_url, supplier, buy_note, tier, compare_coins, notes, updated_by) on table public.prize_sourcing to authenticated;
revoke insert, update, delete, truncate on table public.prize_price_checks from authenticated;
revoke insert, update, delete, truncate on table public.prize_price_reviews from authenticated;
revoke insert, update, delete, truncate on table public.gift_orders from authenticated;

drop policy if exists prize_sourcing_select_admins on public.prize_sourcing;
create policy prize_sourcing_select_admins on public.prize_sourcing
  for select to authenticated using (public.is_admin());
drop policy if exists prize_sourcing_insert_admins on public.prize_sourcing;
create policy prize_sourcing_insert_admins on public.prize_sourcing
  for insert to authenticated with check (public.is_admin());
drop policy if exists prize_sourcing_update_admins on public.prize_sourcing;
create policy prize_sourcing_update_admins on public.prize_sourcing
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists prize_price_checks_select_admins on public.prize_price_checks;
create policy prize_price_checks_select_admins on public.prize_price_checks
  for select to authenticated using (public.is_admin());

drop policy if exists prize_price_reviews_select_admins on public.prize_price_reviews;
create policy prize_price_reviews_select_admins on public.prize_price_reviews
  for select to authenticated using (public.is_admin());

drop policy if exists gift_orders_select_admins on public.gift_orders;
create policy gift_orders_select_admins on public.gift_orders
  for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 7. Functions
-- ---------------------------------------------------------------------------

-- The points rule: ceil_to_5(cents / 100 x markup / dollars_per_point), all in integers: the
-- markup in ten-thousandths (1.07 = 10700) and the point value in ten-thousandths of a dollar
-- (0.10 = 1000), so points = ceil(cents x markup / (rate x 500)) x 5. $35.00 at 1.07 and 10 points =
-- $1: 3500 x 10700 / 500000 = 74.9 -> 75 -> 375. Null when anything is missing or not positive.
create or replace function public.kudos_points_for_cost(p_cents integer, p_markup numeric, p_dollars_per_point numeric)
returns integer
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  markup bigint := round(coalesce(p_markup, 0) * 10000);
  rate bigint := round(coalesce(p_dollars_per_point, 0) * 10000);
  d bigint;
begin
  if p_cents is null or p_cents <= 0 or markup <= 0 or rate <= 0 then
    return null;
  end if;
  d := rate * 500;
  return (((p_cents::bigint * markup) + d - 1) / d * 5)::integer;
end;
$$;
revoke execute on function public.kudos_points_for_cost(integer, numeric, numeric) from public, anon, authenticated;
grant execute on function public.kudos_points_for_cost(integer, numeric, numeric) to service_role;

-- One price check: {"check": …, "review": … or null, "hidden": stock_hidden after it}. Stock out
-- of stock or discontinued hides the gift from the shop; in stock shows it again; unknown leaves it.
-- A new regular price that would change the points, or moves more than the threshold, opens a
-- pending review (a waiting one for the same gift is superseded) and leaves the regular cost and
-- points as they are; a smaller move just updates the regular cost.
create or replace function public.kudos_record_price_check(
  p_prize_id uuid,
  p_observed_cents integer,
  p_regular_cents integer,
  p_stock_status text,
  p_on_sale boolean,
  p_source text,
  p_checked_by text,
  p_actor text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cfg public.settings;
  prize public.prizes;
  src public.prize_sourcing;
  chk public.prize_price_checks;
  rev public.prize_price_reviews;
  v_regular integer;
  v_points integer;
  v_jump boolean;
begin
  if p_checked_by is null or p_checked_by not in ('admin', 'bot') then
    raise exception 'A price check is recorded by an admin or the bot';
  end if;
  if p_stock_status is null or p_stock_status not in ('in_stock', 'out_of_stock', 'discontinued', 'unknown') then
    raise exception 'Pick a stock status';
  end if;
  if p_observed_cents is null and p_stock_status = 'in_stock' then
    raise exception 'Enter the price you saw';
  end if;

  select * into prize from public.prizes z where z.id = p_prize_id for update;
  if not found then
    raise exception 'That gift doesn''t exist anymore';
  end if;
  select * into src from public.prize_sourcing s where s.prize_id = p_prize_id for update;
  if not found then
    raise exception 'Add the gift''s buying details first';
  end if;
  select * into cfg from public.settings s where s.id;

  insert into public.prize_price_checks (prize_id, observed_cents, regular_cents, stock_status, on_sale, source, checked_by, actor, note)
  values (
    p_prize_id, p_observed_cents, p_regular_cents, p_stock_status, coalesce(p_on_sale, false),
    nullif(btrim(coalesce(p_source, '')), ''), p_checked_by, nullif(btrim(coalesce(p_actor, '')), ''), nullif(btrim(coalesce(p_note, '')), '')
  )
  returning * into chk;

  update public.prize_sourcing s set
    current_cost_cents = coalesce(p_observed_cents, s.current_cost_cents),
    stock_status = p_stock_status,
    on_sale = coalesce(p_on_sale, false),
    price_source = coalesce(chk.source, s.price_source),
    last_checked_at = chk.checked_at
  where s.prize_id = p_prize_id;

  if p_stock_status in ('out_of_stock', 'discontinued') then
    update public.prizes z set stock_hidden = true where z.id = p_prize_id;
  elsif p_stock_status = 'in_stock' then
    update public.prizes z set stock_hidden = false where z.id = p_prize_id;
  end if;

  -- The regular price this check says: given, or the price seen when it isn't a sale.
  v_regular := coalesce(p_regular_cents, case when not coalesce(p_on_sale, false) then p_observed_cents end);
  -- A waiting review for another regular price is out of date now (the price moved again, or went
  -- back): it can't be accepted any more.
  if v_regular is not null and prize.type = 'premium_gift' then
    update public.prize_price_reviews r set status = 'superseded'
    where r.prize_id = p_prize_id and r.status = 'pending' and r.new_cost_cents is distinct from v_regular;
  end if;
  if v_regular is not null and v_regular is distinct from src.regular_cost_cents and prize.type = 'premium_gift' then
    v_points := public.kudos_points_for_cost(v_regular, cfg.premium_markup, cfg.dollars_per_point);
    if v_points > 1000000 then
      raise exception 'That regular price would be more than 1,000,000 points. Check the price you entered';
    end if;
    v_jump := src.regular_cost_cents is null
      or abs(v_regular - src.regular_cost_cents)::bigint * 100 > src.regular_cost_cents::bigint * cfg.price_review_threshold_pct;
    if v_points is not null and (v_points is distinct from prize.point_cost or v_jump) then
      update public.prize_price_reviews r set status = 'superseded' where r.prize_id = p_prize_id and r.status = 'pending';
      insert into public.prize_price_reviews (prize_id, price_check_id, old_cost_cents, new_cost_cents, old_points, new_points)
      values (p_prize_id, chk.id, src.regular_cost_cents, v_regular, prize.point_cost, v_points)
      returning * into rev;
    else
      update public.prize_sourcing s set regular_cost_cents = v_regular where s.prize_id = p_prize_id;
    end if;
  end if;

  return jsonb_build_object(
    'check', to_jsonb(chk),
    'review', case when rev.id is null then null else to_jsonb(rev) end,
    'hidden', (select z.stock_hidden from public.prizes z where z.id = p_prize_id)
  );
end;
$$;
revoke execute on function public.kudos_record_price_check(uuid, integer, integer, text, boolean, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_record_price_check(uuid, integer, integer, text, boolean, text, text, text, text) to service_role;

-- Accept (the gift's points become the review's new points, the regular cost its new cost; a sale
-- that is no longer below them ends) or dismiss a waiting review. {"decided": false, …} when it
-- was no longer pending (another admin got there first): nothing changes.
create or replace function public.kudos_decide_price_review(p_review_id uuid, p_accept boolean, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  rev public.prize_price_reviews;
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
begin
  if actor is null then
    raise exception 'Who is deciding is required';
  end if;
  if p_accept is null then
    raise exception 'Accept or dismiss';
  end if;
  -- The gift first, then the review: the same order as kudos_record_price_check() (no deadlock).
  select * into rev from public.prize_price_reviews r where r.id = p_review_id;
  if not found then
    raise exception 'That price review doesn''t exist';
  end if;
  perform 1 from public.prizes z where z.id = rev.prize_id for update;
  select * into rev from public.prize_price_reviews r where r.id = p_review_id for update;
  if rev.status <> 'pending' then
    return jsonb_build_object('decided', false, 'review', to_jsonb(rev));
  end if;

  if p_accept then
    update public.prizes z set
      point_cost = rev.new_points,
      sale_point_cost = case when z.sale_point_cost >= rev.new_points then null else z.sale_point_cost end,
      sale_ends_at = case when z.sale_point_cost >= rev.new_points then null else z.sale_ends_at end
    where z.id = rev.prize_id;
    update public.prize_sourcing s set regular_cost_cents = rev.new_cost_cents, points_override_reason = null
    where s.prize_id = rev.prize_id;
  end if;

  update public.prize_price_reviews r set
    status = case when p_accept then 'accepted' else 'dismissed' end,
    decided_at = now(),
    decided_by = left(actor, 320)
  where r.id = rev.id
  returning * into rev;

  return jsonb_build_object('decided', true, 'review', to_jsonb(rev));
end;
$$;
revoke execute on function public.kudos_decide_price_review(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.kudos_decide_price_review(uuid, boolean, text) to service_role;

-- An admin's points for a premium gift, in one transaction under the gift's lock (the same lock a
-- price check and a review decision take first): a running sale must stay below them (an ended one
-- is cleared), any waiting price review is superseded (it would undo the admin's choice), and the
-- reason (null = the suggestion) goes on the buying details. Returns the points.
create or replace function public.kudos_set_gift_points(p_prize_id uuid, p_points integer, p_reason text, p_actor text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.prizes;
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
begin
  if actor is null then
    raise exception 'Who is setting the points is required';
  end if;
  if p_points is null or p_points < 1 or p_points > 1000000 then
    raise exception 'Points are a whole number from 1 to 1,000,000';
  end if;
  select * into prize from public.prizes z where z.id = p_prize_id for update;
  if not found or prize.type <> 'premium_gift' then
    raise exception 'That gift doesn''t exist anymore';
  end if;
  if prize.sale_point_cost is not null and prize.sale_point_cost >= p_points then
    if prize.sale_ends_at is null or prize.sale_ends_at > now() then
      raise exception 'Its sale is % points; end the sale or keep the points above it', prize.sale_point_cost;
    end if;
    update public.prizes z set sale_point_cost = null, sale_ends_at = null where z.id = prize.id;
  end if;
  -- New points only: a waiting review was worked out against the old ones.
  if prize.point_cost is distinct from p_points then
    update public.prize_price_reviews r set status = 'superseded' where r.prize_id = prize.id and r.status = 'pending';
    update public.prizes z set point_cost = p_points where z.id = prize.id;
  end if;
  -- The reason, on the gift's buying details (made now if it has none yet).
  insert into public.prize_sourcing (prize_id, points_override_reason, updated_by)
  values (prize.id, left(nullif(btrim(coalesce(p_reason, '')), ''), 500), left(actor, 320))
  on conflict (prize_id) do update set points_override_reason = excluded.points_override_reason, updated_by = excluded.updated_by;
  return p_points;
end;
$$;
revoke execute on function public.kudos_set_gift_points(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.kudos_set_gift_points(uuid, integer, text, text) to service_role;

-- An admin's regular cost for a gift (null = unknown), under the gift's lock: a change supersedes
-- any waiting price review (it was worked out from an older price). {"changed": true|false}.
create or replace function public.kudos_set_regular_cost(p_prize_id uuid, p_cents integer, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  src public.prize_sourcing;
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
begin
  if actor is null then
    raise exception 'Who is setting the cost is required';
  end if;
  if p_cents is not null and (p_cents < 1 or p_cents > 100000000) then
    raise exception 'The regular cost is a dollar amount like 35 or 129.95';
  end if;
  perform 1 from public.prizes z where z.id = p_prize_id for update;
  if not found then
    raise exception 'That gift doesn''t exist anymore';
  end if;
  select * into src from public.prize_sourcing s where s.prize_id = p_prize_id for update;
  if not found then
    raise exception 'Add the gift''s buying details first';
  end if;
  if src.regular_cost_cents is not distinct from p_cents then
    return jsonb_build_object('changed', false);
  end if;
  update public.prize_price_reviews r set status = 'superseded' where r.prize_id = p_prize_id and r.status = 'pending';
  update public.prize_sourcing s set regular_cost_cents = p_cents, updated_by = left(actor, 320) where s.prize_id = p_prize_id;
  return jsonb_build_object('changed', true);
end;
$$;
revoke execute on function public.kudos_set_regular_cost(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.kudos_set_regular_cost(uuid, integer, text) to service_role;

-- The order for a premium gift (or apparel) request: the order number and what we actually paid.
-- An approved request moves to ordered (its hold becomes the one spend); one already ordered
-- elsewhere (apparel from its own page) gets its order recorded. A request that already has an
-- order keeps it: {"ordered": false, "recorded": false, "order": the first one}. "ordered": this call
-- placed it; "recorded": this call saved the order details.
create or replace function public.kudos_record_gift_order(
  p_redemption_id uuid,
  p_order_number text,
  p_actual_paid_cents integer,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.redemptions;
  prize_type text;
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

  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  if not found then
    raise exception 'Redemption not found';
  end if;
  select z.type into prize_type from public.prizes z where z.id = r.prize_id;
  if prize_type not in ('premium_gift', 'apparel') then
    raise exception 'Only premium gifts and apparel are ordered from the Order queue';
  end if;
  if r.status not in ('approved', 'ordered', 'shipped', 'delivered') then
    raise exception 'Only approved requests can be ordered (this one is %)', r.status;
  end if;

  -- One order per request: a second "Mark ordered" (another admin, an old page) never replaces it.
  select * into ord from public.gift_orders o where o.redemption_id = r.id;
  if found then
    return jsonb_build_object('ordered', false, 'recorded', false, 'redemption', to_jsonb(r), 'order', to_jsonb(ord));
  end if;
  insert into public.gift_orders (redemption_id, order_number, actual_paid_cents, ordered_by)
  values (r.id, number, p_actual_paid_cents, left(actor, 320))
  returning * into ord;

  if r.status = 'approved' then
    r := public.transition_redemption(r.id, 'ordered', actor, null, null, null, null);
    placed := true;
  end if;

  return jsonb_build_object('ordered', placed, 'recorded', true, 'redemption', to_jsonb(r), 'order', to_jsonb(ord));
end;
$$;
revoke execute on function public.kudos_record_gift_order(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.kudos_record_gift_order(uuid, text, integer, text) to service_role;

-- Shipped, with tracking (a link and/or a number with its carrier). An ordered request moves to
-- shipped; a shipped one only has its tracking corrected. {"shipped": true when this call moved it}.
create or replace function public.kudos_ship_gift(
  p_redemption_id uuid,
  p_tracking_url text,
  p_tracking_number text,
  p_tracking_carrier text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.redemptions;
  url text := nullif(btrim(coalesce(p_tracking_url, '')), '');
  num text := nullif(btrim(coalesce(p_tracking_number, '')), '');
  carrier text := nullif(btrim(coalesce(p_tracking_carrier, '')), '');
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
  moved boolean := false;
begin
  if actor is null then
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

  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  if not found then
    raise exception 'Redemption not found';
  end if;
  if not exists (select 1 from public.gift_orders o where o.redemption_id = r.id) then
    raise exception 'Record the order first (order number and what you paid)';
  end if;
  if r.status = 'ordered' then
    r := public.transition_redemption(r.id, 'shipped', actor, null, url, null, null);
    moved := true;
  elsif r.status <> 'shipped' then
    raise exception 'Only ordered requests can be marked shipped (this one is %)', r.status;
  end if;

  update public.redemptions x set
    tracking_url = coalesce(url, x.tracking_url),
    tracking_number = coalesce(num, x.tracking_number),
    tracking_carrier = coalesce(carrier, x.tracking_carrier),
    updated_at = now()
  where x.id = r.id
  returning * into r;

  return jsonb_build_object('shipped', moved, 'redemption', to_jsonb(r));
end;
$$;
revoke execute on function public.kudos_ship_gift(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_ship_gift(uuid, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- save_prize(): keeps a premium gift's points (same signature and grants as 20261122000100)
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
      -- No order sent: a new prize goes to the end of the list.
      coalesce((p ->> 'sort_order')::integer, (select coalesce(max(o.sort_order) + 1, 0) from public.prizes o)),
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
      -- A premium gift's points change only on the Gift shelf or by a price review, never from the
      -- general prize form (kept here, under the row lock, so a review accepted meanwhile isn't undone).
      point_cost = case when z.type = 'premium_gift' then z.point_cost else (p ->> 'point_cost')::integer end,
      stock = case when p ? 'stock' then (p ->> 'stock')::integer else z.stock end,
      is_published = coalesce((p ->> 'is_published')::boolean, false),
      -- No order sent: keep its place (the list's order is set by kudos_reorder_prizes()).
      sort_order = case when p ? 'sort_order' and p ->> 'sort_order' is not null then (p ->> 'sort_order')::integer else z.sort_order end,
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
-- The checkout: premium gifts too (same signature and grants as 20261119000300)
-- ---------------------------------------------------------------------------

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

  -- Physical items ship: apparel and premium gifts need a full address (the same checks as before).
  if prize.type in ('apparel', 'premium_gift') then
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
