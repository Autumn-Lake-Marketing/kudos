-- Kudos: the Rewards manager role, request notification settings and the request reminder log
-- (feat/kudos-admin-layout). Repo file only: apply it by hand when Avi says so, BEFORE deploying
-- the code that uses it (see the README). Additive and safe to run more than once: no rows are
-- added, changed or removed, no existing policy or function changes, and it touches only Kudos
-- objects (the shared Supabase project has other apps' tables).
--
--   1. people_giving_settings.role also allows 'rewards_manager' (between member and admin). A
--      rewards manager handles reward requests (Requests, Approvals) and the Order queue, nothing
--      else. It counts like the admin roles: an active, non-guest, non-bot teammate with an email
--      matched to the Slack sign-in (auth_email()). It isn't an admin: is_admin(),
--      is_super_admin_user() and giving (create_kudos_with_points(), the giving mode) treat it as
--      a member. Only super admins and owners set roles (the existing people_giving_settings
--      policies; unchanged).
--   2. is_rewards_manager() and can_fulfil_rewards() (= is_admin() or is_rewards_manager()):
--      SECURITY DEFINER, search_path '', the same person checks as is_admin(); never for public or
--      anon. They answer only about the caller.
--   3. Reads only, through new policies beside the existing ones (which stay as they are): every
--      row of redemptions, prize_sourcing (cost, buy links), gift_orders and direct_gifts, and
--      every row of prizes, prize_denominations, prize_variants and prize_images (unpublished,
--      archived and hidden ones too: a request keeps its prize). Writes stay with the service-role
--      functions the server calls after its own check (assertFulfilment()). Settings, giving
--      settings, the ledger, gift card codes, people writes and everything else are unchanged:
--      the server reads the few settings those pages need with the service role after the check.
--   4. kudos_notification_prefs: per person, "new request" notifications by Slack and by email
--      (no row = both on). Row level security: your own row (read, update), admins read all; the
--      server saves it with the service role for the signed-in person only.
--   5. kudos_request_reminders: one row per request and stage. A run claims a reminder with a
--      10-minute lease (kudos_claim_request_reminder()), sends it, then sets sent_at; one that reached
--      nobody gives its lease back at once, and a lease left by a run that was cut off expires, so a
--      later run sends it. A sent reminder is never sent again. Service role only.

-- ---------------------------------------------------------------------------
-- 1. The role
-- ---------------------------------------------------------------------------

alter table public.people_giving_settings drop constraint if exists people_giving_settings_role_check;
alter table public.people_giving_settings
  add constraint people_giving_settings_role_check check (role in ('member', 'rewards_manager', 'admin', 'super_admin'));

comment on column public.people_giving_settings.role is
  'Kudos role: member (default), rewards_manager (handles reward requests and the Order queue only; gives points like a member), admin (Kudos admin; gives within their allowance in both giving modes) or super_admin (admin, unlimited giving, and the only role that changes limits, roles and the giving mode). Counts only for an active, non-guest, non-bot teammate. Set by super admins and owners only.';

-- ---------------------------------------------------------------------------
-- 2. Who handles reward requests
-- ---------------------------------------------------------------------------

-- An active, non-guest, non-bot teammate with role rewards_manager whose email is the signed-in
-- Slack teammate's (auth_email()), as is_admin() checks the admin roles.
create or replace function public.is_rewards_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.people_giving_settings g
    join public.people p on p.id = g.person_id
    where g.role = 'rewards_manager'
      and p.is_active
      and not p.is_guest
      and not p.is_bot
      and p.email is not null
      and lower(p.email) = public.auth_email()
  )
$$;

-- Admins (owners, admins, super admins) and rewards managers: who may see the requests and the
-- Order queue.
create or replace function public.can_fulfil_rewards()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or public.is_rewards_manager()
$$;

revoke execute on function public.is_rewards_manager() from public, anon;
grant execute on function public.is_rewards_manager() to authenticated, service_role;
revoke execute on function public.can_fulfil_rewards() from public, anon;
grant execute on function public.can_fulfil_rewards() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. What they may read (select only; the existing policies are unchanged)
-- ---------------------------------------------------------------------------

drop policy if exists redemptions_select_fulfilment on public.redemptions;
create policy redemptions_select_fulfilment on public.redemptions
  for select to authenticated using (public.can_fulfil_rewards());

drop policy if exists prize_sourcing_select_fulfilment on public.prize_sourcing;
create policy prize_sourcing_select_fulfilment on public.prize_sourcing
  for select to authenticated using (public.can_fulfil_rewards());

drop policy if exists gift_orders_select_fulfilment on public.gift_orders;
create policy gift_orders_select_fulfilment on public.gift_orders
  for select to authenticated using (public.can_fulfil_rewards());

drop policy if exists direct_gifts_select_fulfilment on public.direct_gifts;
create policy direct_gifts_select_fulfilment on public.direct_gifts
  for select to authenticated using (public.can_fulfil_rewards());

drop policy if exists prizes_select_fulfilment on public.prizes;
create policy prizes_select_fulfilment on public.prizes
  for select to authenticated using (public.can_fulfil_rewards());

drop policy if exists prize_denominations_select_fulfilment on public.prize_denominations;
create policy prize_denominations_select_fulfilment on public.prize_denominations
  for select to authenticated using (public.can_fulfil_rewards());

drop policy if exists prize_variants_select_fulfilment on public.prize_variants;
create policy prize_variants_select_fulfilment on public.prize_variants
  for select to authenticated using (public.can_fulfil_rewards());

drop policy if exists prize_images_select_fulfilment on public.prize_images;
create policy prize_images_select_fulfilment on public.prize_images
  for select to authenticated using (public.can_fulfil_rewards());

-- ---------------------------------------------------------------------------
-- 4. Request notification settings
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_notification_prefs (
  person_id uuid primary key references public.people (id) on delete cascade,
  request_slack boolean not null default true,
  request_email boolean not null default true,
  updated_at timestamptz not null default now()
);

comment on table public.kudos_notification_prefs is
  'Per person: new reward request notifications (and their reminders) by Slack DM and by email. No row = both on. Read only for people who handle requests (admins, rewards managers).';

alter table public.kudos_notification_prefs enable row level security;

revoke all on table public.kudos_notification_prefs from public, anon, authenticated;
grant select on table public.kudos_notification_prefs to authenticated;
grant update (request_slack, request_email, updated_at) on table public.kudos_notification_prefs to authenticated;
grant all on table public.kudos_notification_prefs to service_role;

drop policy if exists kudos_notification_prefs_select on public.kudos_notification_prefs;
create policy kudos_notification_prefs_select on public.kudos_notification_prefs
  for select to authenticated using (person_id = public.my_person_id() or public.is_admin());

drop policy if exists kudos_notification_prefs_update_own on public.kudos_notification_prefs;
create policy kudos_notification_prefs_update_own on public.kudos_notification_prefs
  for update to authenticated using (person_id = public.my_person_id()) with check (person_id = public.my_person_id());

-- ---------------------------------------------------------------------------
-- 5. Request reminders sent (one per request and stage)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_request_reminders (
  redemption_id uuid not null references public.redemptions (id) on delete cascade,
  stage text not null check (stage in ('requested', 'approved', 'ordered', 'shipped')),
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (redemption_id, stage)
);

comment on table public.kudos_request_reminders is
  'The hourly request reminder (/api/cron/request-reminders): one row per request and stage. Claimed with a 10-minute lease (kudos_claim_request_reminder()), then sent_at once it went out; never sent twice. Service role only.';

-- Service role only: RLS on, and the only policy matches no row (the service role bypasses RLS).
alter table public.kudos_request_reminders enable row level security;
drop policy if exists kudos_request_reminders_no_access on public.kudos_request_reminders;
create policy kudos_request_reminders_no_access on public.kudos_request_reminders
  for select to authenticated using (false);

revoke all on table public.kudos_request_reminders from public, anon, authenticated;
grant select, insert, update, delete on table public.kudos_request_reminders to service_role;

-- Claims a request's reminder for one stage: true when this call holds it (no row yet, or an unsent
-- one whose lease has run out, e.g. a run the platform cut off). Service role only.
create or replace function public.kudos_claim_request_reminder(p_redemption uuid, p_stage text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  claimed boolean;
begin
  if not trusted then
    raise exception 'Only the Kudos server can send reminders' using errcode = '42501';
  end if;
  insert into public.kudos_request_reminders (redemption_id, stage, claimed_at)
  values (p_redemption, p_stage, now())
  on conflict (redemption_id, stage) do update set claimed_at = now()
    where public.kudos_request_reminders.sent_at is null
      and public.kudos_request_reminders.claimed_at < now() - interval '10 minutes'
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

revoke execute on function public.kudos_claim_request_reminder(uuid, text) from public, anon, authenticated;
grant execute on function public.kudos_claim_request_reminder(uuid, text) to service_role;
