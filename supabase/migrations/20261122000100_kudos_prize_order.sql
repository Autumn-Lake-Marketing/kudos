-- Prize order (Admin > Prizes, drag and drop): one order for the shop, /kudos-prizes and the
-- Slack redeem dropdown.
--
--   1. Backfill: prizes.sort_order (there since 20261110000100, default 0, set by hand in the
--      prize form) becomes 0, 1, 2, ... in today's display order (sort_order, name, id), so every
--      prize has its own place. Archived prizes come after the others.
--   2. save_prize(): a new prize with no order goes to the end; an edit with no order keeps its
--      place (the form no longer sends one). Same signature and grants.
--   3. kudos_reorder_prizes(ids): an admin saves the whole new order at once. The list must be
--      exactly the prizes that aren't archived (no missing, extra or repeated ids); they get
--      0..n-1 in that order and archived ones follow, all in one transaction with every prize row
--      locked (two admins dropping at once apply one after the other). Security invoker, so the
--      admins-only RLS policies on prizes apply as for every other catalogue write, plus an
--      explicit is_admin() check.

-- 1. Backfill ---------------------------------------------------------------

with ranked as (
  select id, (row_number() over (order by is_archived, sort_order, name, id) - 1)::integer as n
  from public.prizes
)
update public.prizes z set sort_order = ranked.n
from ranked
where z.id = ranked.id and z.sort_order is distinct from ranked.n;

-- 2. save_prize(): new prizes at the end, edits keep their place -------------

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
      point_cost = (p ->> 'point_cost')::integer,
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

-- 3. kudos_reorder_prizes() --------------------------------------------------

create or replace function public.kudos_reorder_prizes(p_ids uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  active_ids uuid[];
  total integer := coalesce(cardinality(p_ids), 0);
begin
  if not (
    public.is_admin()
    or current_setting('role', true) = 'service_role'
    or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
  ) then
    raise exception 'Only admins can change the prize order' using errcode = '42501';
  end if;
  if total = 0 then
    raise exception 'Send the prizes in their new order';
  end if;
  if array_position(p_ids, null) is not null or (select count(distinct x) from unnest(p_ids) x) <> total then
    raise exception 'The prize list changed. Reload the page and try again';
  end if;

  -- Every prize row, locked in one order (a second reorder waits for this one).
  perform 1 from public.prizes z order by z.id for no key update;
  select coalesce(array_agg(z.id), '{}') into active_ids from public.prizes z where not z.is_archived;
  if cardinality(active_ids) <> total or not (active_ids <@ p_ids and p_ids <@ active_ids) then
    raise exception 'The prize list changed. Reload the page and try again';
  end if;

  update public.prizes z set sort_order = (t.n - 1)::integer
  from unnest(p_ids) with ordinality as t (id, n)
  where z.id = t.id and z.sort_order is distinct from (t.n - 1)::integer;

  with archived as (
    select z.id, (total + row_number() over (order by z.sort_order, z.name, z.id) - 1)::integer as n
    from public.prizes z
    where z.is_archived
  )
  update public.prizes z set sort_order = archived.n
  from archived
  where z.id = archived.id and z.sort_order is distinct from archived.n;

  return total;
end;
$$;

revoke execute on function public.kudos_reorder_prizes(uuid[]) from public, anon;
grant execute on function public.kudos_reorder_prizes(uuid[]) to authenticated, service_role;
