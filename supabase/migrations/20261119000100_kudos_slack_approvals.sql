-- Kudos: approve or decline prize requests from Slack. Repo file only: apply it by hand on
-- staging when Avi says so (see the README), after 20261117000300_kudos_roles_and_giving_mode.sql.
-- Additive and safe to run more than once; no rows are changed.
--
--   1. redemption_admin_messages: every Slack message Kudos posted to admins about a request (a DM
--      to each admin, and the fulfillment channel's notice), so all of them can be updated once
--      someone acts ("Approved by …"). Written and read by the service role only.
--   2. redemptions.decided_by / decided_by_person_id: who approved, declined or cancelled it.
--   3. kudos_act_on_redemption(): the one place a request still waiting is approved or declined,
--      from Slack or the web. It locks the redemption row, so of two admins clicking at once one
--      acts and the other is told who got there first: one approval, one refund, one order.

-- ---------------------------------------------------------------------------
-- Who decided
-- ---------------------------------------------------------------------------

alter table public.redemptions
  add column if not exists decided_by text check (decided_by is null or char_length(decided_by) between 1 and 320),
  add column if not exists decided_by_person_id uuid references public.people (id) on delete set null;

comment on column public.redemptions.decided_by is
  'Who approved, declined or cancelled the request: an admin''s email, "auto-approve", or "requester".';
comment on column public.redemptions.decided_by_person_id is
  'The person who approved, declined or cancelled it, when known (Slack shows them as a mention).';

-- ---------------------------------------------------------------------------
-- Slack messages about a request, so every one of them can be updated
-- ---------------------------------------------------------------------------

create table if not exists public.redemption_admin_messages (
  id uuid primary key default gen_random_uuid(),
  redemption_id uuid not null references public.redemptions (id) on delete cascade,
  -- The channel Slack answered with (a DM's D… id, or the fulfillment channel's C… / G… id).
  channel text not null check (channel ~ '^[A-Z][A-Z0-9]{2,40}$'),
  ts text not null check (ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  created_at timestamptz not null default now(),
  unique (redemption_id, channel)
);

comment on table public.redemption_admin_messages is
  'Slack messages posted to admins about a request (service role only); updated when it is approved, declined or cancelled.';

-- Service role only: RLS on, and the only policy matches no row, so signed-in people and
-- visitors can neither read nor write it (the service role bypasses RLS).
alter table public.redemption_admin_messages enable row level security;
drop policy if exists redemption_admin_messages_no_access on public.redemption_admin_messages;
create policy redemption_admin_messages_no_access on public.redemption_admin_messages
  for select to authenticated using (false);

-- ---------------------------------------------------------------------------
-- Approve or decline a request that is still waiting
-- ---------------------------------------------------------------------------

-- {"acted": true, "redemption": …} when this call approved or declined it; {"acted": false, …}
-- (nothing changed) when it was no longer requested, with the row as it is now, so the caller can
-- say who got there first. Declining returns the held points and any reserved stock through
-- transition_redemption(), exactly once. Called by the server only after it checked the caller
-- is an admin (a verified Slack user's role, or the signed-in admin).
create or replace function public.kudos_act_on_redemption(
  p_redemption_id uuid,
  p_action text,
  p_actor text,
  p_actor_person_id uuid default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.redemptions;
  actor text := nullif(btrim(coalesce(p_actor, '')), '');
begin
  if p_action is null or p_action not in ('approve', 'decline') then
    raise exception 'Unknown action: pick approve or decline';
  end if;
  if actor is null then
    raise exception 'Who is acting is required';
  end if;

  -- One at a time per request: a second click waits here, then sees the first one's result.
  select * into r from public.redemptions x where x.id = p_redemption_id for update;
  if not found then
    raise exception 'Redemption not found';
  end if;

  if r.status <> 'requested' then
    return jsonb_build_object('acted', false, 'redemption', to_jsonb(r));
  end if;

  r := public.transition_redemption(
    r.id,
    case p_action when 'approve' then 'approved' else 'declined' end,
    actor,
    p_note,
    null,
    null,
    null
  );

  update public.redemptions x
  set decided_by = left(actor, 320),
      decided_by_person_id = p_actor_person_id,
      updated_at = now()
  where x.id = r.id
  returning * into r;

  return jsonb_build_object('acted', true, 'redemption', to_jsonb(r));
end;
$$;

revoke all on function public.kudos_act_on_redemption(uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.kudos_act_on_redemption(uuid, text, text, uuid, text) to service_role;
