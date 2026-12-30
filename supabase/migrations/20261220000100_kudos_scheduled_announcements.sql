-- Kudos: scheduled Coach announcements and holiday sets (feat/kudos-scheduled-announcements, Avi
-- Dec 20, 2026). Repo file only: apply it by hand in the SQL editor, right after
-- 20261218000100_kudos_coach_connector.sql and BEFORE deploying the code that uses it (the app reads
-- the new columns by name). Additive and safe to run more than once; it touches only Kudos objects
-- (the shared Supabase project has other apps' tables) and changes what no existing row means.
--
--   1. kudos_coach_drafts: scheduled_for / scheduled_by / scheduled_at (an admin approved a waiting
--      announcement for a later time: announcements only, only while it waits, never while it's
--      being posted or held), proposed_send_at (the bot's suggested time for an announcement: it only
--      prefills the admin's scheduler and never schedules anything), and a partial index for the cron.
--   2. A trigger: taking a posting claim (an admin's Post now, or the cron at the scheduled time) or
--      deciding the draft (posted, found in the channel, declined) ends its schedule, so a schedule
--      never outlives the wait it describes. Editing keeps it.
--   3. Service-role functions (the caller is checked on the server first: assertAdmin() for the
--      admin actions, CRON_SECRET for the cron): kudos_coach_schedule_post() (approve + schedule),
--      kudos_coach_reschedule_post(), kudos_coach_unschedule_post() (back to a plain waiting draft)
--      and kudos_coach_claim_scheduled() (the cron: due drafts claimed one attempt each, with the same
--      5-minute lease as kudos_coach_claim_post(), FOR UPDATE SKIP LOCKED, so overlapping runs, or a
--      run and an admin's Post now, never post twice). Posting itself goes through the connector's
--      kudos_coach_confirm_post() / _finish_post() / _release_post() / _resolve_post(), unchanged.
--   4. kudos_coach_create_draft() again, with the same signature: it also stores proposed_send_at,
--      and its 50-waiting cap leaves out scheduled drafts (they were approved for later).
--   5. settings.holiday_sets: the built-in holiday sets that are on (default Secular / US and
--      Jewish; Christian / other religious off). Admins change it with their own session (the
--      settings_update_admins policy), like the other recognition settings.
--   6. kudos_special_dates: the builtin_key check also lists the Jewish holidays added in the app
--      (dropped and added again by its name).

-- ---------------------------------------------------------------------------
-- 1. Schedule columns on kudos_coach_drafts
-- ---------------------------------------------------------------------------

alter table public.kudos_coach_drafts add column if not exists scheduled_for timestamptz;
alter table public.kudos_coach_drafts add column if not exists scheduled_by text;
alter table public.kudos_coach_drafts add column if not exists scheduled_at timestamptz;
alter table public.kudos_coach_drafts add column if not exists proposed_send_at timestamptz;

comment on column public.kudos_coach_drafts.scheduled_for is
  'An admin approved this waiting announcement to be posted at this time (the coach-scheduled cron posts it once). Null when it is not scheduled.';
comment on column public.kudos_coach_drafts.scheduled_by is
  'The admin who set the current schedule (their email); also recorded as decided_by when the cron posts it.';
comment on column public.kudos_coach_drafts.scheduled_at is
  'When the current schedule was set.';
comment on column public.kudos_coach_drafts.proposed_send_at is
  'The bot''s suggested time for an announcement. Only prefills the admin''s scheduler; never schedules anything.';

alter table public.kudos_coach_drafts drop constraint if exists kudos_coach_drafts_scheduled_by_check;
alter table public.kudos_coach_drafts add constraint kudos_coach_drafts_scheduled_by_check
  check (scheduled_by is null or char_length(scheduled_by) between 1 and 320);

-- A schedule is all three columns or none, and only on an announcement that waits, isn't being
-- posted and isn't held.
alter table public.kudos_coach_drafts drop constraint if exists kudos_coach_drafts_schedule_check;
alter table public.kudos_coach_drafts add constraint kudos_coach_drafts_schedule_check check (
  (scheduled_for is null) = (scheduled_by is null)
  and (scheduled_for is null) = (scheduled_at is null)
  and (scheduled_for is null or (kind = 'announcement' and status = 'pending' and posting_claimed_at is null and not post_uncertain))
);

alter table public.kudos_coach_drafts drop constraint if exists kudos_coach_drafts_send_at_check;
alter table public.kudos_coach_drafts add constraint kudos_coach_drafts_send_at_check
  check (kind = 'announcement' or proposed_send_at is null);

-- What the cron reads every few minutes: only the scheduled rows.
create index if not exists kudos_coach_drafts_scheduled_for_idx on public.kudos_coach_drafts (scheduled_for) where scheduled_for is not null;

-- ---------------------------------------------------------------------------
-- 2. A claim or a decision ends the schedule
-- ---------------------------------------------------------------------------

create or replace function public.kudos_coach_drafts_schedule_end()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.scheduled_for is not null and (new.status <> 'pending' or new.posting_claimed_at is not null or new.post_uncertain) then
    new.scheduled_for := null;
    new.scheduled_by := null;
    new.scheduled_at := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.kudos_coach_drafts_schedule_end() from public, anon, authenticated;

drop trigger if exists kudos_coach_drafts_schedule_end on public.kudos_coach_drafts;
create trigger kudos_coach_drafts_schedule_end before update on public.kudos_coach_drafts
  for each row execute function public.kudos_coach_drafts_schedule_end();

-- ---------------------------------------------------------------------------
-- 3. Schedule, reschedule, unschedule, and the cron's claim (service role only)
-- ---------------------------------------------------------------------------

-- An admin approves a waiting announcement to be posted at p_at (after now, at most 366 days ahead):
-- scheduled true, or false with why ('decided' + who, 'busy' + who is posting it, 'uncertain': held
-- until an admin checks the channel, 'scheduled' + who already scheduled it). A posting claim left
-- past its lease is held first, as kudos_coach_claim_post() does. Nothing is posted here.
create or replace function public.kudos_coach_schedule_post(p_id uuid, p_actor text, p_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'Who is scheduling?';
  end if;
  if p_at is null then
    raise exception 'Pick a date and time';
  end if;
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found then
    raise exception 'That draft doesn''t exist' using errcode = 'P0001';
  end if;
  if d.kind <> 'announcement' then
    raise exception 'Only an announcement can be scheduled' using errcode = 'P0001';
  end if;
  if d.status <> 'pending' then
    return jsonb_build_object('scheduled', false, 'reason', 'decided', 'status', d.status, 'by', d.decided_by, 'scheduled_for', null);
  end if;
  if d.posting_claimed_at is not null and d.posting_claimed_at > now() - interval '5 minutes' then
    return jsonb_build_object('scheduled', false, 'reason', 'busy', 'status', d.status, 'by', d.posting_claimed_by, 'scheduled_for', null);
  end if;
  if d.posting_claimed_at is not null then
    update public.kudos_coach_drafts set
      post_uncertain = true,
      posting_claimed_at = null,
      posting_claimed_by = null,
      posting_attempt = null,
      last_error = 'An earlier post was interrupted. It may be in the kudos channel.',
      updated_at = now()
    where id = p_id;
    return jsonb_build_object('scheduled', false, 'reason', 'uncertain', 'status', d.status, 'by', null, 'scheduled_for', null);
  end if;
  if d.post_uncertain then
    return jsonb_build_object('scheduled', false, 'reason', 'uncertain', 'status', d.status, 'by', null, 'scheduled_for', null);
  end if;
  if d.scheduled_for is not null then
    return jsonb_build_object('scheduled', false, 'reason', 'scheduled', 'status', d.status, 'by', d.scheduled_by, 'scheduled_for', d.scheduled_for);
  end if;
  if p_at <= now() then
    raise exception 'Pick a time in the future' using errcode = 'P0001';
  end if;
  if p_at > now() + interval '366 days' then
    raise exception 'Pick a time within a year' using errcode = 'P0001';
  end if;
  update public.kudos_coach_drafts set
    scheduled_for = p_at,
    scheduled_by = lower(btrim(p_actor)),
    scheduled_at = now(),
    last_error = null,
    updated_at = now()
  where id = p_id;
  return jsonb_build_object('scheduled', true, 'reason', null, 'status', 'pending', 'by', lower(btrim(p_actor)), 'scheduled_for', p_at);
end;
$$;

revoke execute on function public.kudos_coach_schedule_post(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.kudos_coach_schedule_post(uuid, text, timestamptz) to service_role;

-- A new time for a scheduled announcement (the same rules): scheduled true, or false with why
-- ('decided', 'busy': its time came and it's being posted, 'uncertain', 'not_scheduled').
create or replace function public.kudos_coach_reschedule_post(p_id uuid, p_actor text, p_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'Who is scheduling?';
  end if;
  if p_at is null then
    raise exception 'Pick a date and time';
  end if;
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found then
    raise exception 'That draft doesn''t exist' using errcode = 'P0001';
  end if;
  if d.kind <> 'announcement' then
    raise exception 'Only an announcement can be scheduled' using errcode = 'P0001';
  end if;
  if d.status <> 'pending' then
    return jsonb_build_object('scheduled', false, 'reason', 'decided', 'status', d.status, 'by', d.decided_by, 'scheduled_for', null);
  end if;
  if d.posting_claimed_at is not null and d.posting_claimed_at > now() - interval '5 minutes' then
    return jsonb_build_object('scheduled', false, 'reason', 'busy', 'status', d.status, 'by', d.posting_claimed_by, 'scheduled_for', null);
  end if;
  if d.post_uncertain or d.posting_claimed_at is not null then
    return jsonb_build_object('scheduled', false, 'reason', 'uncertain', 'status', d.status, 'by', null, 'scheduled_for', null);
  end if;
  if d.scheduled_for is null then
    return jsonb_build_object('scheduled', false, 'reason', 'not_scheduled', 'status', d.status, 'by', null, 'scheduled_for', null);
  end if;
  if p_at <= now() then
    raise exception 'Pick a time in the future' using errcode = 'P0001';
  end if;
  if p_at > now() + interval '366 days' then
    raise exception 'Pick a time within a year' using errcode = 'P0001';
  end if;
  update public.kudos_coach_drafts set
    scheduled_for = p_at,
    scheduled_by = lower(btrim(p_actor)),
    scheduled_at = now(),
    updated_at = now()
  where id = p_id;
  return jsonb_build_object('scheduled', true, 'reason', null, 'status', 'pending', 'by', lower(btrim(p_actor)), 'scheduled_for', p_at);
end;
$$;

revoke execute on function public.kudos_coach_reschedule_post(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.kudos_coach_reschedule_post(uuid, text, timestamptz) to service_role;

-- Cancel a schedule: the announcement waits again as a plain draft (edit, approve or decline it as
-- before). unscheduled true, or false with why ('decided' + who, 'busy': being posted right now,
-- 'not_scheduled').
create or replace function public.kudos_coach_unschedule_post(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found then
    raise exception 'That draft doesn''t exist' using errcode = 'P0001';
  end if;
  if d.status <> 'pending' then
    return jsonb_build_object('unscheduled', false, 'reason', 'decided', 'status', d.status, 'by', d.decided_by);
  end if;
  if d.posting_claimed_at is not null and d.posting_claimed_at > now() - interval '5 minutes' then
    return jsonb_build_object('unscheduled', false, 'reason', 'busy', 'status', d.status, 'by', d.posting_claimed_by);
  end if;
  if d.scheduled_for is null then
    return jsonb_build_object('unscheduled', false, 'reason', 'not_scheduled', 'status', d.status, 'by', null);
  end if;
  update public.kudos_coach_drafts set scheduled_for = null, scheduled_by = null, scheduled_at = null, updated_at = now() where id = p_id;
  return jsonb_build_object('unscheduled', true, 'reason', null, 'status', 'pending', 'by', null);
end;
$$;

revoke execute on function public.kudos_coach_unschedule_post(uuid) from public, anon, authenticated;
grant execute on function public.kudos_coach_unschedule_post(uuid) to service_role;

-- The cron: up to p_limit (1–20) scheduled announcements whose time came, soonest first, each claimed
-- for posting by one new attempt (the same 5-minute lease as kudos_coach_claim_post(); the claim is
-- the scheduler's, so a post records them as who approved it). Rows another transaction holds (an
-- admin's Post now, an overlapping run) are skipped, and a claim ends the schedule (the trigger), so
-- each due draft is claimed once. Held, claimed and decided drafts are never picked. Returns
-- [{id, attempt, scheduled_for, scheduled_by}]. Nothing is posted here.
create or replace function public.kudos_coach_claim_scheduled(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
  v_attempt uuid;
  v_out jsonb := '[]'::jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 20 then
    raise exception 'Claim 1 to 20 scheduled posts at a time';
  end if;
  for d in
    select * from public.kudos_coach_drafts
     where scheduled_for is not null and scheduled_for <= now()
       and status = 'pending' and kind = 'announcement' and posting_claimed_at is null and not post_uncertain
     order by scheduled_for, id
     limit p_limit
     for update skip locked
  loop
    v_attempt := gen_random_uuid();
    update public.kudos_coach_drafts set
      posting_claimed_at = now(),
      posting_claimed_by = d.scheduled_by,
      posting_attempt = v_attempt,
      updated_at = now()
    where id = d.id;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', d.id, 'attempt', v_attempt, 'scheduled_for', d.scheduled_for, 'scheduled_by', d.scheduled_by));
  end loop;
  return v_out;
end;
$$;

revoke execute on function public.kudos_coach_claim_scheduled(integer) from public, anon, authenticated;
grant execute on function public.kudos_coach_claim_scheduled(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. kudos_coach_create_draft(): the same, plus proposed_send_at (announcements only, from about
--    now to a year ahead; the server checks the exact window first), and the 50-waiting cap counts
--    only drafts that wait for an admin (a scheduled one was approved for later)
-- ---------------------------------------------------------------------------

create or replace function public.kudos_coach_create_draft(p_token uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.kudos_bot_tokens%rowtype;
  existing public.kudos_coach_drafts%rowtype;
  pending integer;
  v_kind text := p ->> 'kind';
  v_key text := nullif(p ->> 'idempotency_key', '');
  v_people uuid[] := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'audience_person_ids', '[]'::jsonb))::uuid), '{}');
  v_groups uuid[] := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'audience_group_ids', '[]'::jsonb))::uuid), '{}');
  v_award uuid := nullif(p ->> 'award_id', '')::uuid;
  v_send_at timestamptz := nullif(p ->> 'proposed_send_at', '')::timestamptz;
  v_id uuid;
begin
  -- One draft at a time per bot, so the pending count and the key check can't race.
  select * into t from public.kudos_bot_tokens where id = p_token for no key update;
  if not found or t.revoked_at is not null or not ('draft' = any (t.scopes)) then
    raise exception 'This bot can''t draft' using errcode = '42501';
  end if;
  if v_key is not null then
    select * into existing from public.kudos_coach_drafts where token_id = p_token and idempotency_key = v_key;
    if found then
      return jsonb_build_object('created', false, 'id', existing.id, 'status', existing.status);
    end if;
  end if;
  select count(*) into pending from public.kudos_coach_drafts where token_id = p_token and status = 'pending' and scheduled_for is null;
  if pending >= 50 then
    raise exception 'This bot already has 50 drafts waiting for an admin' using errcode = 'P0001';
  end if;
  if v_send_at is not null and (v_send_at < now() - interval '5 minutes' or v_send_at > now() + interval '367 days') then
    raise exception 'proposed_send_at must be from now to a year ahead' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from unnest(v_people) x
    where not exists (select 1 from public.people pp where pp.id = x and pp.is_active and not pp.is_bot and not pp.is_guest)
  ) then
    raise exception 'Someone in the audience isn''t an active teammate' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_groups) x where not exists (select 1 from public.kudos_groups g where g.id = x)) then
    raise exception 'A group in the audience doesn''t exist' using errcode = 'P0001';
  end if;
  if v_award is not null and not exists (select 1 from public.kudos_awards a where a.id = v_award and a.active and a.archived_at is null) then
    raise exception 'That spot award isn''t active' using errcode = 'P0001';
  end if;
  insert into public.kudos_coach_drafts (
    token_id, kind, title, body, gif_url, audience_person_ids, audience_group_ids,
    suggested_points, award_id, proposed_date, proposed_send_at, rationale, idempotency_key
  ) values (
    p_token, v_kind, nullif(p ->> 'title', ''), p ->> 'body', nullif(p ->> 'gif_url', ''), (select coalesce(array_agg(distinct x), '{}') from unnest(v_people) x),
    (select coalesce(array_agg(distinct x), '{}') from unnest(v_groups) x),
    nullif(p ->> 'suggested_points', '')::integer, v_award, nullif(p ->> 'proposed_date', '')::date, v_send_at, nullif(p ->> 'rationale', ''), v_key
  )
  returning id into v_id;
  return jsonb_build_object('created', true, 'id', v_id, 'status', 'pending');
end;
$$;

revoke execute on function public.kudos_coach_create_draft(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_coach_create_draft(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Holiday sets
-- ---------------------------------------------------------------------------

alter table public.settings add column if not exists holiday_sets text[] not null default '{secular,jewish}';

alter table public.settings drop constraint if exists kudos_settings_holiday_sets_check;
alter table public.settings add constraint kudos_settings_holiday_sets_check
  check (holiday_sets <@ array['secular', 'jewish', 'other_religious']::text[] and cardinality(holiday_sets) <= 3);

comment on column public.settings.holiday_sets is
  'The built-in holiday sets that are on (Admin > Recognition > Special dates): secular (US), jewish, other_religious. Default secular and jewish. Custom dates always show.';

-- ---------------------------------------------------------------------------
-- 6. The built-in keys (the connector's 15 and the Jewish holidays added since)
-- ---------------------------------------------------------------------------

alter table public.kudos_special_dates drop constraint if exists kudos_special_dates_builtin_key_check;
alter table public.kudos_special_dates add constraint kudos_special_dates_builtin_key_check check (
  builtin_key is null or builtin_key in (
    'new_years_day', 'valentines_day', 'st_patricks_day', 'memorial_day', 'independence_day', 'labor_day', 'halloween',
    'thanksgiving', 'christmas_eve', 'christmas_day', 'new_years_eve', 'rosh_hashanah', 'yom_kippur', 'hanukkah', 'passover',
    'tu_bishvat', 'purim', 'yom_hashoah', 'yom_hazikaron', 'yom_haatzmaut', 'lag_baomer', 'shavuot', 'tisha_bav', 'sukkot', 'shemini_atzeret'
  )
);
