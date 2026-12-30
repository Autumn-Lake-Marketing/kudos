-- Kudos review fixes (F11): a prize is saved all at once. Repo file only: apply it by hand when
-- Avi says so (see the README). One new service-role function; no table changes, safe to run
-- more than once.
--
-- Before this, saving a prize wrote the prize, then each amount, size/color and photo in
-- separate requests, so a failure part-way (e.g. an amount over the $1,000,000 cap) left a
-- half-saved, possibly published prize. Now the app works out the change (which saved rows to
-- update, which to add, which to retire; rows are never deleted) and save_prize() applies all
-- of it, plus any new photos, in one transaction: everything or nothing.
--
-- p_plan:
--   prize:         {type, category, name, description, brand, point_cost, stock?, is_published,
--                   sort_order}  (no "stock" key = keep the current stock)
--   denominations: {update: [{id, point_cost, is_active, sort_order, tremendous_product_id?}],
--                   insert: [{value_cents, point_cost, is_active, sort_order, tremendous_product_id}],
--                   deactivate: [id]}  (no "tremendous_product_id" key = keep the mapping)
--   variants:      {update: [{id, is_active, sort_order, stock?}],
--                   insert: [{size, color, stock, is_active, sort_order}], deactivate: [id]}
--   images:        [{storage_path, url, alt}]  (added after the existing photos)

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
    insert into public.prizes (id, type, category, name, description, brand, point_cost, stock, is_published, sort_order)
    values (
      p_prize_id, p ->> 'type', p ->> 'category', p ->> 'name', coalesce(p ->> 'description', ''), p ->> 'brand',
      (p ->> 'point_cost')::integer, (p ->> 'stock')::integer, coalesce((p ->> 'is_published')::boolean, false),
      coalesce((p ->> 'sort_order')::integer, 0)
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
      sort_order = coalesce((p ->> 'sort_order')::integer, 0)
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
