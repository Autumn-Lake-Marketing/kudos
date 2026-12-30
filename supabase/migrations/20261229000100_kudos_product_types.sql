-- Kudos product types: what kind of product a physical gift is, for the Rewards store's filter
-- (feat/store-upgrade-catalog, Avi Dec 28, 2026). Repo file only: apply it by hand in the SQL editor,
-- right after 20261228000100_kudos_order_tracking.sql and BEFORE the code that uses it. Safe to run
-- more than once. It touches only this repo's own Kudos tables (public.prizes) and one Kudos function.
--
--   1. prizes.product_type: one of eight fixed values, or null (not set). Things we ship only in the
--      app (premium gifts and apparel); gift cards keep their own gift_card_group. Members read it
--      with the rest of the row (the existing policies decide which rows); admins set it.
--   2. save_prize(): the same function and permissions (service role only) as in
--      20261125000100_kudos_premium_gifts.sql, plus product_type. Left out of a save = kept.
--   3. The 30 starter shelf gifts get theirs, matched by prize_sourcing.seed_key, only where it is
--      still null (so an admin's own choice is never overwritten, on a second run either).
--
-- No policy, grant, trigger or row outside those 30 changes. Don't run an older migration again after
-- it: that would put the older save_prize() back.

-- ---------------------------------------------------------------------------
-- 1. The column
-- ---------------------------------------------------------------------------

alter table public.prizes
  add column if not exists product_type text;
alter table public.prizes drop constraint if exists prizes_product_type_check;
alter table public.prizes add constraint prizes_product_type_check check (
  product_type is null
  or product_type in ('tech_audio', 'drinkware', 'desk_office', 'home_kitchen', 'coffee_food', 'travel_carry', 'wellness', 'apparel')
);
comment on column public.prizes.product_type is 'Things we ship: the kind of product, for the store''s filter (src/lib/points/product-types.ts). Null = not set. Gift cards use gift_card_group.';

-- ---------------------------------------------------------------------------
-- 2. save_prize() keeps and sets it (same signature and grants)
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
      amount_mode, amount_min_cents, amount_max_cents, tremendous_product_id, questions, product_type
    )
    values (
      p_prize_id, p ->> 'type', p ->> 'category', p ->> 'name', coalesce(p ->> 'description', ''), p ->> 'brand',
      (p ->> 'point_cost')::integer, (p ->> 'stock')::integer, coalesce((p ->> 'is_published')::boolean, false),
      -- No order sent: a new prize goes to the end of the list.
      coalesce((p ->> 'sort_order')::integer, (select coalesce(max(o.sort_order) + 1, 0) from public.prizes o)),
      coalesce(p ->> 'amount_mode', 'fixed'), (p ->> 'amount_min_cents')::integer, (p ->> 'amount_max_cents')::integer,
      p ->> 'tremendous_product_id', coalesce(p -> 'questions', '[]'::jsonb), p ->> 'product_type'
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
      questions = case when p ? 'questions' then coalesce(p -> 'questions', '[]'::jsonb) else z.questions end,
      product_type = case when p ? 'product_type' then p ->> 'product_type' else z.product_type end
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
-- 3. The starter shelf's product types (src/lib/seed/starter-shelf.json)
-- ---------------------------------------------------------------------------

update public.prizes z set product_type = t.product_type
from public.prize_sourcing s, (values
  ('yeti-rambler-20-oz-tumbler', 'drinkware'),
  ('stanley-quencher-h2-0-flowstate-40-oz', 'drinkware'),
  ('owala-freesip-24-oz-bottle', 'drinkware'),
  ('apple-airtag-2nd-generation', 'tech_audio'),
  ('yankee-candle-22-oz-large-jar', 'home_kitchen'),
  ('lululemon-everywhere-belt-bag-1l', 'travel_carry'),
  ('anker-nano-power-bank-10k', 'tech_audio'),
  ('jbl-go-4', 'tech_audio'),
  ('jbl-clip-5', 'tech_audio'),
  ('jbl-endurance-peak-3', 'tech_audio'),
  ('ninja-air-fryer-4-qt', 'home_kitchen'),
  ('ember-mug-2-10-oz', 'drinkware'),
  ('yeti-daytrip-5l-lunch-box', 'travel_carry'),
  ('dyson-hushjet-mini-cool', 'home_kitchen'),
  ('bose-soundlink-flex-2nd-gen', 'tech_audio'),
  ('jbl-tune-770nc', 'tech_audio'),
  ('jbl-flip-7', 'tech_audio'),
  ('amazon-kindle-16gb-newest-model', 'tech_audio'),
  ('jbl-charge-6', 'tech_audio'),
  ('theragun-mini-3rd-gen', 'wellness'),
  ('ninja-creami-deluxe-11-in-1', 'home_kitchen'),
  ('apple-airpods-pro-3', 'tech_audio'),
  ('weber-q-1200n-portable-gas-grill', 'home_kitchen'),
  ('bose-quietcomfort-ultra-earbuds-2nd-gen', 'tech_audio'),
  ('bose-soundlink-max', 'tech_audio'),
  ('jbl-partybox-on-the-go-2-plus', 'tech_audio'),
  ('apple-ipad-11-inch-a16', 'tech_audio'),
  ('nintendo-switch-2-mario-kart-world-bundle', 'tech_audio'),
  ('dyson-v10-konical', 'home_kitchen'),
  ('dyson-v15-detect', 'home_kitchen')
) as t (seed_key, product_type)
where s.prize_id = z.id and s.seed_key = t.seed_key and z.product_type is null;
