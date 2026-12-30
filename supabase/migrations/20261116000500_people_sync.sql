-- Kudos review fixes: who counts as a teammate, and saving Slack profiles safely. Repo file only:
-- apply it by hand when Avi says so (see the README). Additive and safe to run more than once;
-- keeps every row (new columns default to "not a guest", team unknown).
--
--   1. (review F7) people.slack_team_id and people.is_guest: Slack guests (single- and
--      multi-channel) and people from other organizations (Slack Connect) are never made active
--      by the app, and is_member() no longer lets a guest in even if a row is active.
--   2. (review F16) upsert_person_from_slack() saves a Slack profile in one locked step, so a
--      team_join, a user_change and a first kudos arriving at once all succeed with one row.
--   3. (review F22) A Slack profile only takes over an existing row with the same email (and no
--      Slack id) when that row is a bare placeholder: no points, no kudos, no redemptions. It
--      never inherits someone else's history; it gets its own row instead (without the email, so
--      the unique email index still holds, and an admin can sort it out).

alter table public.people
  add column if not exists slack_team_id text,
  add column if not exists is_guest boolean not null default false;

comment on column public.people.slack_team_id is 'The Slack workspace (team) the profile belongs to, when Slack said.';
comment on column public.people.is_guest is 'Not a full member of this workspace (a Slack guest, or someone from another organization): never a member.';

-- A member is an admin, or an active, non-guest person in the directory with the same email.
create or replace function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1
    from public.people p
    where p.is_active
      and not p.is_guest
      and p.email is not null
      and lower(p.email) = public.auth_email()
  )
$$;

-- p: {slack_user_id, email, display_name, real_name, avatar_url, title, is_active, is_bot,
--     slack_team_id, is_guest}. p_create false: only update someone already in the directory
-- (guests and other organizations are never added). Returns {created, person} (person null when
-- nothing was saved).
create or replace function public.upsert_person_from_slack(p jsonb, p_create boolean default true)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  slack_id text := nullif(btrim(p ->> 'slack_user_id'), '');
  mail text := lower(nullif(btrim(p ->> 'email'), ''));
  found_id uuid;
  row_out public.people;
begin
  if slack_id is null then
    raise exception 'A Slack user id is required';
  end if;
  -- One save at a time per Slack user: a second one waits, then finds the first one's row.
  perform pg_advisory_xact_lock(hashtextextended('person:' || slack_id, 0));

  select x.id into found_id from public.people x where x.slack_user_id = slack_id;

  if found_id is null and mail is not null then
    -- Link to an existing row with this email only if it's a placeholder with no history.
    select x.id into found_id
    from public.people x
    where lower(x.email) = mail
      and x.slack_user_id is null
      and not exists (select 1 from public.points_ledger l where l.person_id = x.id or l.giver_id = x.id)
      and not exists (select 1 from public.kudos k where k.giver_id = x.id)
      and not exists (select 1 from public.kudos_recipients r where r.person_id = x.id)
      and not exists (select 1 from public.redemptions d where d.person_id = x.id)
    for update;
  end if;

  -- An email that's already someone else's row is never written onto this one (the unique
  -- email index would refuse it): the row keeps the email it had.
  if mail is not null and exists (select 1 from public.people x where lower(x.email) = mail and x.id is distinct from found_id) then
    mail := null;
  end if;

  if found_id is not null then
    update public.people x set
      slack_user_id = slack_id,
      email = coalesce(mail, case when x.slack_user_id = slack_id then x.email end),
      display_name = p ->> 'display_name',
      real_name = p ->> 'real_name',
      avatar_url = p ->> 'avatar_url',
      title = p ->> 'title',
      is_active = coalesce((p ->> 'is_active')::boolean, true),
      is_bot = coalesce((p ->> 'is_bot')::boolean, false),
      slack_team_id = coalesce(nullif(p ->> 'slack_team_id', ''), x.slack_team_id),
      is_guest = coalesce((p ->> 'is_guest')::boolean, false)
    where x.id = found_id
    returning * into row_out;
    return jsonb_build_object('created', false, 'person', to_jsonb(row_out));
  end if;

  if not p_create then
    return jsonb_build_object('created', false, 'person', null);
  end if;

  insert into public.people (slack_user_id, email, display_name, real_name, avatar_url, title, is_active, is_bot, slack_team_id, is_guest)
  values (
    slack_id, mail, p ->> 'display_name', p ->> 'real_name', p ->> 'avatar_url', p ->> 'title',
    coalesce((p ->> 'is_active')::boolean, true), coalesce((p ->> 'is_bot')::boolean, false),
    nullif(p ->> 'slack_team_id', ''), coalesce((p ->> 'is_guest')::boolean, false)
  )
  returning * into row_out;
  return jsonb_build_object('created', true, 'person', to_jsonb(row_out));
end;
$$;

revoke execute on function public.upsert_person_from_slack(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.upsert_person_from_slack(jsonb, boolean) to service_role;
