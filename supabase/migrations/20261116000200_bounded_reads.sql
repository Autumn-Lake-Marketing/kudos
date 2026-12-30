-- Kudos review fixes: pages that read a bounded amount, however much history there is. Repo
-- file only: apply it by hand when Avi says so (see the README). New read-only functions only;
-- no table changes, safe to run more than once.
--
-- Before this, the home page loaded every kudos a person ever received (and put all their ids in
-- one URL, which breaks past a few hundred and is cut off at 1000 rows), and Admin > Points loaded
-- the whole ledger to add up balances. Now:
--   1. received_kudos(person) is the kudos one person received, for a paged, newest-first list.
--   2. person_kudos_counts(person) is how many they received and gave, and from how many people.
--   3. points_balances() adds up each person's ledger in the database (balances are still
--      derived from the append-only ledger, never stored).
-- All three are "security invoker": row level security applies as for a plain select, so a member
-- sees exactly what they could read before (the feed; only their own ledger rows).

-- Kudos where the person is a recipient (the caller orders and pages it).
create or replace function public.received_kudos(p_person_id uuid)
returns setof public.kudos
language sql
stable
security invoker
set search_path = ''
as $$
  select k.*
  from public.kudos k
  where exists (select 1 from public.kudos_recipients r where r.kudos_id = k.id and r.person_id = p_person_id)
$$;

create or replace function public.person_kudos_counts(p_person_id uuid)
returns table (received integer, given integer, givers integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    (select count(*)::integer from public.kudos_recipients r where r.person_id = p_person_id),
    (select count(*)::integer from public.kudos k where k.giver_id = p_person_id),
    (select count(distinct k.giver_id)::integer
       from public.kudos k
       join public.kudos_recipients r on r.kudos_id = k.id
      where r.person_id = p_person_id)
$$;

-- Mirrors balanceOf() in src/lib/points/math.ts: earned = gives + adjustments; on hold = holds -
-- releases - spends; available = earned - on hold - spent.
create or replace function public.points_balances()
returns table (person_id uuid, earned integer, held integer, spent integer, available integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select t.person_id,
         t.earned,
         t.holds - t.releases - t.spent as held,
         t.spent,
         t.earned - (t.holds - t.releases - t.spent) - t.spent as available
  from (
    select l.person_id,
           coalesce(sum(l.amount) filter (where l.kind in ('give', 'adjust')), 0)::integer as earned,
           coalesce(sum(l.amount) filter (where l.kind = 'hold'), 0)::integer as holds,
           coalesce(sum(l.amount) filter (where l.kind = 'release'), 0)::integer as releases,
           coalesce(sum(l.amount) filter (where l.kind = 'spend'), 0)::integer as spent
    from public.points_ledger l
    group by l.person_id
  ) t
$$;

revoke execute on function public.received_kudos(uuid) from public, anon;
revoke execute on function public.person_kudos_counts(uuid) from public, anon;
revoke execute on function public.points_balances() from public, anon;
grant execute on function public.received_kudos(uuid) to authenticated, service_role;
grant execute on function public.person_kudos_counts(uuid) to authenticated, service_role;
grant execute on function public.points_balances() to authenticated, service_role;
