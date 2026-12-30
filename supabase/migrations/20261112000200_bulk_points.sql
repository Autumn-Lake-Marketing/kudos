-- Kudos: give (or take) the same points to many people at once, all or nothing. Repo file only:
-- apply it by hand when Avi says so (see the README). One new service-role function; no tables,
-- columns or policies change, nothing outside the Kudos tables.
--
-- The rules are adjust_points()'s, for every person in the list: a whole amount other than zero,
-- a reason, a known person, and no balance below zero. Each person gets their own 'adjust' row
-- in the append-only ledger (same amount, reason and admin). If anyone fails a check, nothing is
-- written for anyone.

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
  perform 1 from public.people p where p.id = any (ids) order by p.id for update;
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

revoke execute on function public.adjust_points_bulk(uuid[], integer, text, text) from public, anon, authenticated;
grant execute on function public.adjust_points_bulk(uuid[], integer, text, text) to service_role;
