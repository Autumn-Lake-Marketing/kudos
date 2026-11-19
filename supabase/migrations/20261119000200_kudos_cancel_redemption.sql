-- Kudos: the person who asked for a prize can cancel it while it's still waiting for an admin.
-- Repo file only: apply it by hand on staging when Avi says so (see the README), after
-- 20261119000100_kudos_slack_approvals.sql. Additive and safe to run more than once; no rows are
-- changed (the status check is widened, never narrowed).
--
--   1. A new status, cancelled (with cancelled_at): only from requested, only by the requester.
--   2. kudos_cancel_redemption(): the signed-in requester (my_person_id()), from the web.
--      kudos_cancel_redemption_for(): the same for the Slack button, called by the server with the
--      person a verified Slack user id belongs to (service role only).
--   Both lock the redemption row and return the held points (a release entry) and any reserved
--   stock exactly once; a repeat or a request that has moved on changes nothing.

do $$
begin
  if exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'redemptions_status_check' and conrelid = 'public.redemptions'::regclass
  ) then
    alter table public.redemptions drop constraint redemptions_status_check;
  end if;
  alter table public.redemptions
    add constraint redemptions_status_check
    check (status in ('requested', 'approved', 'ordered', 'shipped', 'delivered', 'declined', 'cancelled'));
end
$$;

alter table public.redemptions add column if not exists cancelled_at timestamptz;

comment on column public.redemptions.cancelled_at is 'When the requester cancelled it (only possible while requested).';

-- The work, for a known person. Not callable by anyone but the two functions below and the
-- service role.
create or replace function public.kudos_cancel_redemption_for(p_redemption_id uuid, p_person_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.redemptions;
begin
  if p_person_id is null then
    raise exception 'Only the person who asked for it can cancel this request';
  end if;

  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  -- Someone else's request looks the same as a missing one.
  if not found or r.person_id <> p_person_id then
    raise exception 'Only the person who asked for it can cancel this request';
  end if;

  -- Already cancelled, or an admin got there first: nothing changes, and the caller says why.
  if r.status <> 'requested' then
    return jsonb_build_object('cancelled', false, 'redemption', to_jsonb(r));
  end if;

  insert into public.points_ledger (kind, person_id, amount, redemption_id, created_by)
  values ('release', r.person_id, r.points, r.id, 'requester');

  -- Give back only a unit this request actually took.
  if r.stock_reserved then
    if r.variant_id is not null then
      update public.prize_variants v set stock = v.stock + 1 where v.id = r.variant_id;
    else
      update public.prizes z set stock = z.stock + 1 where z.id = r.prize_id and z.stock is not null;
    end if;
  end if;

  update public.redemptions x
  set status = 'cancelled',
      cancelled_at = now(),
      decided_by = 'requester',
      decided_by_person_id = r.person_id,
      updated_at = now()
  where x.id = r.id
  returning * into r;

  return jsonb_build_object('cancelled', true, 'redemption', to_jsonb(r));
end;
$$;

-- The signed-in requester, from the web: who they are comes from their own session.
create or replace function public.kudos_cancel_redemption(p_redemption_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
begin
  if me is null then
    raise exception 'Only the person who asked for it can cancel this request';
  end if;
  return public.kudos_cancel_redemption_for(p_redemption_id, me);
end;
$$;

revoke all on function public.kudos_cancel_redemption_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.kudos_cancel_redemption_for(uuid, uuid) to service_role;
revoke all on function public.kudos_cancel_redemption(uuid) from public, anon;
grant execute on function public.kudos_cancel_redemption(uuid) to authenticated;
