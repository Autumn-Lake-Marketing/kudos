-- Kudos celebrations upgrade, the weekly recognition reminder, analytics segments and the data
-- export log. Repo file only: the PM applies it at ship time, after
-- 20261130000300_kudos_qr_recognition.sql (see the README). Additive: new kudos_* tables and
-- functions, new settings columns (constraints named kudos_settings_*), one new check on
-- public.celebrations, and the ledger's reward `source` check gains 'celebration'.
--
--   1. Birthday privacy: a birthday is a month and a day, never a year (so never an age). Existing
--      birth years are cleared, then a check keeps them out.
--   2. kudos_celebration_prefs: "Post my birthday" / "Post my work anniversary" (no row = both on).
--      A member reads their own row; admins read all; writes only through the functions below.
--   3. Self-service birthday: kudos_set_my_birthday() / kudos_clear_my_birthday() for the
--      signed-in teammate (their own row only, year always null); kudos_my_celebrations() reads it.
--   4. Settings: the celebration DM, the upcoming window, celebration points (super admins and
--      owners only, a guard trigger), and the weekly reminder (weekday, channel, DMs, upcoming
--      lines, its week marker, and the week whose DMs are owed).
--   5. Celebration points: kudos_celebration_rewards (one per person, kind and calendar year) and
--      kudos_grant_celebration_reward() (service role): the guard row and the reward ledger row in
--      one transaction, nothing while points are off.
--   6. kudos_analytics_segments: saved Admin > Analytics segments (any of some groups). Admins only.
--   7. kudos_celebration_days (each posted day and who it owed points, frozen then) and
--      kudos_reminder_dms (the weekly reminder's DMs: a 5-minute lease, then sent once;
--      kudos_claim_reminder_dm()): service role writes, admins read.
--   8. kudos_export_log: one row per report download (who, when, datasets, format, filters, row
--      count; never row data). Append-only; admins read; the server writes it (service role).

-- ---------------------------------------------------------------------------
-- 1. Birthday privacy
-- ---------------------------------------------------------------------------

-- Birth years were optional and are no longer kept: a birthday post never shows an age and an
-- export never carries a birth year. Staging only holds test data, so clearing them loses nothing
-- real; production has no rows yet.
update public.celebrations set year = null where kind = 'birthday' and year is not null;

alter table public.celebrations drop constraint if exists kudos_celebrations_birthday_no_year_check;
alter table public.celebrations add constraint kudos_celebrations_birthday_no_year_check
  check (kind <> 'birthday' or year is null);

comment on column public.celebrations.year is
  'Work anniversaries: the start year (counts the years). Birthdays: always null (month and day only, never an age).';

-- ---------------------------------------------------------------------------
-- 2. Celebration preferences (opt-outs)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_celebration_prefs (
  person_id uuid primary key references public.people (id) on delete cascade,
  birthday_post boolean not null default true,
  anniversary_post boolean not null default true,
  updated_at timestamptz not null default now()
);

comment on table public.kudos_celebration_prefs is
  'Opt-outs of the public birthday / work anniversary posts (no row = both on). Onboarding surveys never read this.';

alter table public.kudos_celebration_prefs enable row level security;

drop policy if exists kudos_celebration_prefs_select on public.kudos_celebration_prefs;
create policy kudos_celebration_prefs_select on public.kudos_celebration_prefs
  for select to authenticated
  using (public.is_admin() or person_id = public.my_person_id());

revoke all on table public.kudos_celebration_prefs from public, anon, authenticated;
grant select on table public.kudos_celebration_prefs to authenticated;
grant all on table public.kudos_celebration_prefs to service_role;

-- The signed-in teammate's own person row, only while they're counted (active, not a guest or a
-- bot). Null otherwise.
create or replace function public.kudos_my_counted_person()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.people p
  where p.id = public.my_person_id()
    and p.is_active and not p.is_guest and not p.is_bot
$$;

revoke execute on function public.kudos_my_counted_person() from public, anon, authenticated;

-- Saves one person's opt-outs (null = keep that one). Shared by the two entry points below.
create or replace function public.kudos_write_celebration_prefs(p_person uuid, p_birthday_post boolean, p_anniversary_post boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.kudos_celebration_prefs;
begin
  insert into public.kudos_celebration_prefs (person_id, birthday_post, anniversary_post, updated_at)
  values (p_person, coalesce(p_birthday_post, true), coalesce(p_anniversary_post, true), now())
  on conflict (person_id) do update
    set birthday_post = coalesce(p_birthday_post, public.kudos_celebration_prefs.birthday_post),
        anniversary_post = coalesce(p_anniversary_post, public.kudos_celebration_prefs.anniversary_post),
        updated_at = now()
  returning * into r;
  return jsonb_build_object('birthdayPost', r.birthday_post, 'anniversaryPost', r.anniversary_post);
end;
$$;

revoke execute on function public.kudos_write_celebration_prefs(uuid, boolean, boolean) from public, anon, authenticated;

-- The signed-in teammate's own opt-outs (the site's /me/celebrations).
create or replace function public.kudos_set_my_celebration_prefs(p_birthday_post boolean, p_anniversary_post boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.kudos_my_counted_person();
begin
  if me is null then
    raise exception 'Only active teammates can change their celebration settings' using errcode = '42501';
  end if;
  return public.kudos_write_celebration_prefs(me, p_birthday_post, p_anniversary_post);
end;
$$;

revoke execute on function public.kudos_set_my_celebration_prefs(boolean, boolean) from public, anon;
grant execute on function public.kudos_set_my_celebration_prefs(boolean, boolean) to authenticated;

-- A known teammate's opt-outs (service role only: the Slack App Home buttons, after Slack's
-- signature check matched the person).
create or replace function public.kudos_set_celebration_prefs_for(p_person uuid, p_birthday_post boolean, p_anniversary_post boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
begin
  if not trusted then
    raise exception 'Only the Kudos server can do this' using errcode = '42501';
  end if;
  if not public.kudos_is_counted(p_person) then
    raise exception 'Only active teammates can change their celebration settings';
  end if;
  return public.kudos_write_celebration_prefs(p_person, p_birthday_post, p_anniversary_post);
end;
$$;

revoke execute on function public.kudos_set_celebration_prefs_for(uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.kudos_set_celebration_prefs_for(uuid, boolean, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Self-service birthday (month and day only)
-- ---------------------------------------------------------------------------

-- The signed-in teammate sets their own birthday. Feb 29 is allowed (posted on Feb 28 in other
-- years). The year is always null. Members never read anyone else's dates.
create or replace function public.kudos_set_my_birthday(p_month integer, p_day integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.kudos_my_counted_person();
  last_day integer;
begin
  if me is null then
    raise exception 'Only active teammates can set a birthday' using errcode = '42501';
  end if;
  if p_month is null or p_month not between 1 and 12 then
    raise exception 'Pick a month';
  end if;
  last_day := case p_month when 2 then 29 when 4 then 30 when 6 then 30 when 9 then 30 when 11 then 30 else 31 end;
  if p_day is null or p_day not between 1 and last_day then
    raise exception 'Pick a day that exists in that month';
  end if;
  insert into public.celebrations (person_id, kind, month, day, year)
  values (me, 'birthday', p_month, p_day, null)
  on conflict (person_id, kind) do update set month = excluded.month, day = excluded.day, year = null;
  return jsonb_build_object('month', p_month, 'day', p_day);
end;
$$;

revoke execute on function public.kudos_set_my_birthday(integer, integer) from public, anon;
grant execute on function public.kudos_set_my_birthday(integer, integer) to authenticated;

create or replace function public.kudos_clear_my_birthday()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.kudos_my_counted_person();
begin
  if me is null then
    raise exception 'Only active teammates can clear a birthday' using errcode = '42501';
  end if;
  delete from public.celebrations where person_id = me and kind = 'birthday';
  return found;
end;
$$;

revoke execute on function public.kudos_clear_my_birthday() from public, anon;
grant execute on function public.kudos_clear_my_birthday() to authenticated;

-- What /me/celebrations shows the signed-in teammate: their birthday (month and day), whether a
-- start date is on file (never the date itself here), and their two switches. No row when they
-- aren't a counted teammate.
create or replace function public.kudos_my_celebrations()
returns table (birthday_month smallint, birthday_day smallint, has_start_date boolean, birthday_post boolean, anniversary_post boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select b.month, b.day,
         exists (select 1 from public.celebrations a where a.person_id = me.id and a.kind = 'work_anniversary'),
         coalesce(pr.birthday_post, true),
         coalesce(pr.anniversary_post, true)
  from (select public.kudos_my_counted_person() as id) me
  left join public.celebrations b on b.person_id = me.id and b.kind = 'birthday'
  left join public.kudos_celebration_prefs pr on pr.person_id = me.id
  where me.id is not null
$$;

revoke execute on function public.kudos_my_celebrations() from public, anon;
grant execute on function public.kudos_my_celebrations() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Settings: celebrations and the weekly reminder
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists celebration_dm_enabled boolean not null default false,
  add column if not exists celebration_upcoming_days smallint not null default 7,
  add column if not exists birthday_points integer not null default 0,
  add column if not exists anniversary_points integer not null default 0,
  add column if not exists kudos_reminder_enabled boolean not null default true,
  add column if not exists kudos_reminder_weekday smallint not null default 4,
  add column if not exists kudos_reminder_channel_id text,
  add column if not exists kudos_reminder_dm_enabled boolean not null default false,
  add column if not exists kudos_reminder_include_upcoming boolean not null default true,
  add column if not exists last_kudos_reminder_week_start date,
  -- The week whose reminder went out with DMs on (saved right after its post): later runs send
  -- the DMs it still owes.
  add column if not exists last_kudos_reminder_dm_week_start date;

alter table public.settings drop constraint if exists kudos_settings_celebration_upcoming_days_check;
alter table public.settings add constraint kudos_settings_celebration_upcoming_days_check
  check (celebration_upcoming_days between 1 and 30);
alter table public.settings drop constraint if exists kudos_settings_celebration_points_check;
alter table public.settings add constraint kudos_settings_celebration_points_check
  check (birthday_points between 0 and 10000 and anniversary_points between 0 and 10000);
alter table public.settings drop constraint if exists kudos_settings_kudos_reminder_weekday_check;
alter table public.settings add constraint kudos_settings_kudos_reminder_weekday_check
  check (kudos_reminder_weekday between 0 and 6);
alter table public.settings drop constraint if exists kudos_settings_kudos_reminder_channel_check;
alter table public.settings add constraint kudos_settings_kudos_reminder_channel_check
  check (kudos_reminder_channel_id is null or kudos_reminder_channel_id ~ '^[CG][A-Z0-9]{6,}$');

comment on column public.settings.kudos_reminder_weekday is
  'The weekly recognition reminder''s day in KUDOS_TIMEZONE: 0 = Sunday ... 6 = Saturday (default 4 = Thursday, the last day of a Sunday-Thursday week).';
comment on column public.settings.birthday_points is
  'Points for a birthday (0 = none; once per person per calendar year; only while points are on). Super admins and owners only.';
comment on column public.settings.anniversary_points is
  'Points for a work anniversary (0 = none; once per person per calendar year; only while points are on). Super admins and owners only.';

-- Celebration points create points, so only super admins and owners change them (like the
-- giving limits in settings_giving_guard()). The service role and table owners are trusted.
create or replace function public.kudos_settings_celebration_points_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  trusted boolean := coalesce((select r.rolsuper or r.rolbypassrls from pg_catalog.pg_roles r where r.rolname = current_user), false);
begin
  if (new.birthday_points, new.anniversary_points) is distinct from (old.birthday_points, old.anniversary_points)
     and not trusted
     and not public.is_super_admin_user() then
    raise exception 'Only super admins can change celebration points' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.kudos_settings_celebration_points_guard() from public, anon;

drop trigger if exists kudos_settings_celebration_points_guard on public.settings;
create trigger kudos_settings_celebration_points_guard before update on public.settings
  for each row execute function public.kudos_settings_celebration_points_guard();

-- ---------------------------------------------------------------------------
-- 5. Celebration points
-- ---------------------------------------------------------------------------

-- The surveys migration's check, with 'celebration' added (the others kept).
alter table public.points_ledger drop constraint if exists kudos_points_ledger_source_check;
alter table public.points_ledger add constraint kudos_points_ledger_source_check
  check (source is null or source in ('survey', 'award', 'challenge', 'celebration'));
-- One reward ledger row per celebration reward row.
create unique index if not exists kudos_points_ledger_one_celebration_reward_idx
  on public.points_ledger (source_id) where kind = 'reward' and source = 'celebration';

-- At most one birthday and one work anniversary reward per person per calendar year (the year it
-- is in KUDOS_TIMEZONE on the day). Append-only, like the ledger.
create table if not exists public.kudos_celebration_rewards (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete restrict,
  kind text not null check (kind in ('birthday', 'work_anniversary')),
  year smallint not null check (year between 2000 and 2100),
  points integer not null check (points between 1 and 10000),
  -- The reward ledger row (written in the same transaction; no foreign key, so the ledger's own
  -- truncate guard is what refuses a truncate).
  ledger_id uuid not null,
  created_at timestamptz not null default now(),
  constraint kudos_celebration_rewards_once unique (person_id, kind, year)
);
create unique index if not exists kudos_celebration_rewards_ledger_idx on public.kudos_celebration_rewards (ledger_id);

alter table public.kudos_celebration_rewards enable row level security;

drop policy if exists kudos_celebration_rewards_select on public.kudos_celebration_rewards;
create policy kudos_celebration_rewards_select on public.kudos_celebration_rewards
  for select to authenticated
  using (public.is_admin() or person_id = public.my_person_id());

revoke all on table public.kudos_celebration_rewards from public, anon, authenticated;
grant select on table public.kudos_celebration_rewards to authenticated;
grant all on table public.kudos_celebration_rewards to service_role;

drop trigger if exists kudos_celebration_rewards_append_only on public.kudos_celebration_rewards;
create trigger kudos_celebration_rewards_append_only before update or delete on public.kudos_celebration_rewards
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_celebration_rewards_no_truncate on public.kudos_celebration_rewards;
create trigger kudos_celebration_rewards_no_truncate before truncate on public.kudos_celebration_rewards
  for each statement execute function public.kudos_append_only();

-- Pays one celebration reward (service role only: the daily celebrations cron, after a
-- successful post). The person row is locked (`for no key update`, like every points function),
-- so two runs at once are counted one after the other: the second finds the guard row and returns
-- {granted: false}. Nothing while points are off, for 0 points, for someone who isn't a counted
-- teammate, or without that date on file. Opted-out people are still paid: the opt-out is about
-- the public post. Returns {granted, reason?, rewardId?, ledgerId?, points?}.
create or replace function public.kudos_grant_celebration_reward(p_person uuid, p_kind text, p_year integer, p_points integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  st public.settings;
  who public.people;
  existing public.kudos_celebration_rewards;
  v_id uuid := gen_random_uuid();
  v_ledger uuid;
  this_year integer := extract(year from now() at time zone 'UTC')::integer;
begin
  if not trusted then
    raise exception 'Only the Kudos server can pay celebration points' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('birthday', 'work_anniversary') then
    raise exception 'Unknown celebration';
  end if;
  -- The year it is in KUDOS_TIMEZONE: within a day of UTC's year.
  if p_year is null or p_year not between this_year - 1 and this_year + 1 then
    raise exception 'That year isn''t this year';
  end if;
  if p_points is null or p_points not between 0 and 10000 then
    raise exception 'Celebration points are 0 to 10,000';
  end if;
  select * into st from public.settings where id;
  if not coalesce(st.points_enabled, false) then
    return jsonb_build_object('granted', false, 'reason', 'points_off');
  end if;
  if p_points = 0 then
    return jsonb_build_object('granted', false, 'reason', 'no_points');
  end if;
  select * into who from public.people where id = p_person for no key update;
  if not found or not who.is_active or who.is_guest or who.is_bot then
    return jsonb_build_object('granted', false, 'reason', 'not_counted');
  end if;
  if not exists (select 1 from public.celebrations c where c.person_id = p_person and c.kind = p_kind) then
    return jsonb_build_object('granted', false, 'reason', 'no_date');
  end if;
  select * into existing from public.kudos_celebration_rewards r
  where r.person_id = p_person and r.kind = p_kind and r.year = p_year;
  if found then
    return jsonb_build_object('granted', false, 'reason', 'already', 'rewardId', existing.id, 'ledgerId', existing.ledger_id, 'points', existing.points);
  end if;
  insert into public.points_ledger (kind, person_id, amount, source, source_id)
  values ('reward', p_person, p_points, 'celebration', v_id)
  returning id into v_ledger;
  insert into public.kudos_celebration_rewards (id, person_id, kind, year, points, ledger_id)
  values (v_id, p_person, p_kind, p_year, p_points, v_ledger);
  return jsonb_build_object('granted', true, 'rewardId', v_id, 'ledgerId', v_ledger, 'points', p_points);
end;
$$;

revoke execute on function public.kudos_grant_celebration_reward(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.kudos_grant_celebration_reward(uuid, text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Analytics segments (admins only)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_analytics_segments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  -- Anyone in any of these groups (each existed when saved; a group deleted since is ignored).
  group_ids uuid[] not null check (cardinality(group_ids) between 1 and 50),
  include_inactive boolean not null default false,
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists kudos_analytics_segments_name_idx on public.kudos_analytics_segments (lower(btrim(name)));

alter table public.kudos_analytics_segments enable row level security;

drop policy if exists kudos_analytics_segments_select on public.kudos_analytics_segments;
create policy kudos_analytics_segments_select on public.kudos_analytics_segments
  for select to authenticated
  using (public.is_admin());

revoke all on table public.kudos_analytics_segments from public, anon, authenticated;
grant select on table public.kudos_analytics_segments to authenticated;
grant all on table public.kudos_analytics_segments to service_role;

-- Creates (p_id null) or updates a segment. p: {name, groupIds, includeInactive, actor}. Admins
-- (their own session) or the service role after assertAdmin().
create or replace function public.kudos_save_segment(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_groups uuid[];
  v_id uuid;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change segments' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Give the segment a name (up to 60 characters)';
  end if;
  if jsonb_typeof(p -> 'groupIds') is distinct from 'array' then
    raise exception 'Pick at least one group';
  end if;
  begin
    select coalesce(array_agg(distinct x::uuid), '{}') into v_groups from jsonb_array_elements_text(p -> 'groupIds') x;
  exception when invalid_text_representation then
    raise exception 'One of those groups doesn''t exist anymore';
  end;
  if cardinality(v_groups) = 0 then
    raise exception 'Pick at least one group';
  end if;
  if cardinality(v_groups) > 50 then
    raise exception 'Pick at most 50 groups';
  end if;
  if exists (select 1 from unnest(v_groups) g where not exists (select 1 from public.kudos_groups k where k.id = g)) then
    raise exception 'One of those groups doesn''t exist anymore';
  end if;
  if exists (select 1 from public.kudos_analytics_segments s where lower(btrim(s.name)) = lower(v_name) and s.id is distinct from p_id) then
    raise exception 'There''s already a segment called %', v_name;
  end if;
  if p_id is null then
    insert into public.kudos_analytics_segments (name, group_ids, include_inactive, created_by)
    values (v_name, v_groups, coalesce((p ->> 'includeInactive')::boolean, false), nullif(p ->> 'actor', ''))
    returning id into v_id;
  else
    update public.kudos_analytics_segments
      set name = v_name, group_ids = v_groups, include_inactive = coalesce((p ->> 'includeInactive')::boolean, false), updated_at = now()
      where id = p_id
      returning id into v_id;
    if v_id is null then
      raise exception 'That segment doesn''t exist anymore';
    end if;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.kudos_save_segment(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_segment(uuid, jsonb) to authenticated, service_role;

create or replace function public.kudos_delete_segment(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change segments' using errcode = '42501';
  end if;
  delete from public.kudos_analytics_segments where id = p_id;
  return found;
end;
$$;

revoke execute on function public.kudos_delete_segment(uuid) from public, anon;
grant execute on function public.kudos_delete_segment(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6b. Days posted (what each owed) and the weekly reminder's DM claims (service role writes)
-- ---------------------------------------------------------------------------

-- One row per day whose celebration post went out (or whose celebrants all turned their post
-- off), written only after that: who was due celebration points and how many, frozen then. Later
-- cron runs pay what's still unpaid from the last week of these rows (kudos_grant_celebration_reward()
-- refuses a second payment), so a claim still posting, or a post that failed, owes nothing.
create table if not exists public.kudos_celebration_days (
  day date primary key,
  -- [{"personId": uuid, "kind": "birthday" | "work_anniversary", "points": 1..10000}] (empty: nothing due).
  due jsonb not null default '[]'::jsonb check (jsonb_typeof(due) = 'array' and jsonb_array_length(due) <= 5000),
  posted_at timestamptz not null default now()
);

alter table public.kudos_celebration_days enable row level security;

drop policy if exists kudos_celebration_days_select on public.kudos_celebration_days;
create policy kudos_celebration_days_select on public.kudos_celebration_days
  for select to authenticated
  using (public.is_admin());

revoke all on table public.kudos_celebration_days from public, anon, authenticated;
grant select on table public.kudos_celebration_days to authenticated;
grant all on table public.kudos_celebration_days to service_role;

drop trigger if exists kudos_celebration_days_append_only on public.kudos_celebration_days;
create trigger kudos_celebration_days_append_only before update or delete on public.kudos_celebration_days
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_celebration_days_no_truncate on public.kudos_celebration_days;
create trigger kudos_celebration_days_no_truncate before truncate on public.kudos_celebration_days
  for each statement execute function public.kudos_append_only();

-- The weekly reminder's DMs: one row per person per week. A run claims a DM with a 5-minute lease
-- (kudos_claim_reminder_dm()), sends it, then sets sent_at; a DM Slack refused gives its lease back
-- at once, and a lease left by a run that was cut off expires, so a later run sends it. A sent DM
-- is never sent again.
create table if not exists public.kudos_reminder_dms (
  week_start date not null,
  person_id uuid not null references public.people (id) on delete cascade,
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (week_start, person_id)
);

alter table public.kudos_reminder_dms enable row level security;

drop policy if exists kudos_reminder_dms_select on public.kudos_reminder_dms;
create policy kudos_reminder_dms_select on public.kudos_reminder_dms
  for select to authenticated
  using (public.is_admin());

revoke all on table public.kudos_reminder_dms from public, anon, authenticated;
grant select on table public.kudos_reminder_dms to authenticated;
grant all on table public.kudos_reminder_dms to service_role;

-- Claims one person's reminder DM for the week: true when this call holds it (no row yet, or an
-- unsent one whose lease has run out). Service role only.
create or replace function public.kudos_claim_reminder_dm(p_week date, p_person uuid)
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
  insert into public.kudos_reminder_dms (week_start, person_id, claimed_at)
  values (p_week, p_person, now())
  on conflict (week_start, person_id) do update set claimed_at = now()
    where public.kudos_reminder_dms.sent_at is null
      and public.kudos_reminder_dms.claimed_at < now() - interval '5 minutes'
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

revoke execute on function public.kudos_claim_reminder_dm(date, uuid) from public, anon, authenticated;
grant execute on function public.kudos_claim_reminder_dm(date, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Export log (append-only; no row data)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_export_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid references public.people (id) on delete restrict,
  admin_email text not null check (char_length(admin_email) between 3 and 320),
  datasets text[] not null check (
    cardinality(datasets) between 1 and 8
    and datasets <@ array['people', 'kudos', 'ledger', 'redemptions', 'awards', 'challenges', 'qr', 'surveys']::text[]
  ),
  format text not null check (format in ('csv', 'xlsx')),
  -- The range, dates, segment and groups asked for. Never row data (kudos_log_export() builds it).
  filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object' and pg_column_size(filters) <= 4096),
  row_count integer not null check (row_count >= 0),
  created_at timestamptz not null default now()
);
create index if not exists kudos_export_log_created_idx on public.kudos_export_log (created_at desc);

alter table public.kudos_export_log enable row level security;

drop policy if exists kudos_export_log_select on public.kudos_export_log;
create policy kudos_export_log_select on public.kudos_export_log
  for select to authenticated
  using (public.is_admin());

revoke all on table public.kudos_export_log from public, anon, authenticated;
grant select on table public.kudos_export_log to authenticated;
grant all on table public.kudos_export_log to service_role;

drop trigger if exists kudos_export_log_append_only on public.kudos_export_log;
create trigger kudos_export_log_append_only before update or delete on public.kudos_export_log
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_export_log_no_truncate on public.kudos_export_log;
create trigger kudos_export_log_no_truncate before truncate on public.kudos_export_log
  for each statement execute function public.kudos_append_only();

-- One row per download (service role only, after assertAdmin()): typed filters, so nothing else
-- can be stored in it.
create or replace function public.kudos_log_export(
  p_admin uuid,
  p_admin_email text,
  p_datasets text[],
  p_format text,
  p_range text,
  p_from date,
  p_to date,
  p_segment uuid,
  p_group_ids uuid[],
  p_row_count integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  v_id uuid;
begin
  if not trusted then
    raise exception 'Only the Kudos server can log an export' using errcode = '42501';
  end if;
  if p_range is not null and p_range not in ('4w', '3m', '6m', '12m', 'all', 'custom') then
    raise exception 'Unknown range';
  end if;
  if cardinality(coalesce(p_group_ids, '{}')) > 50 then
    raise exception 'Too many groups';
  end if;
  insert into public.kudos_export_log (admin_id, admin_email, datasets, format, filters, row_count)
  values (
    p_admin,
    lower(btrim(coalesce(p_admin_email, ''))),
    p_datasets,
    p_format,
    jsonb_strip_nulls(jsonb_build_object(
      'range', p_range,
      'from', p_from,
      'to', p_to,
      'segment', p_segment,
      'groups', case when cardinality(coalesce(p_group_ids, '{}')) > 0 then to_jsonb(p_group_ids) end
    )),
    p_row_count
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.kudos_log_export(uuid, text, text[], text, text, date, date, uuid, uuid[], integer) from public, anon, authenticated;
grant execute on function public.kudos_log_export(uuid, text, text[], text, text, date, date, uuid, uuid[], integer) to service_role;
