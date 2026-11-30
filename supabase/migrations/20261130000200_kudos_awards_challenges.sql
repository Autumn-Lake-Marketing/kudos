-- Kudos spot awards and challenges. Repo file only: the PM applies it at ship time, after
-- 20261130000100_kudos_surveys.sql (see the README). Additive: new kudos_* tables, functions,
-- policies and one private Storage bucket, plus one settings column (the challenges cron's run
-- marker). The points ledger is not changed: the surveys migration's `reward` kind already allows
-- source 'award' and 'challenge' (source_id = the grant or the claim); two new unique indexes make
-- sure each grant and each claim pays at most once.
--
--   1. Groups (kudos_groups, kudos_group_members): named sets of teammates (counted people only),
--      managed by admins. Challenges are aimed at them; reusable later.
--   2. Spot awards (kudos_awards, kudos_award_givers): a named award with a set number of points
--      (0 = recognition only), an optional budget of N awards per period (monthly, quarterly,
--      yearly in KUDOS_TIMEZONE, or manual with "Reset budget"), and delegated givers. Created and
--      changed by super admins and owners only (they create points). Admins and super admins can
--      always give; members only when delegated.
--   3. kudos_award_grants: every award given, append-only (only its Slack card is added, once).
--      kudos_give_award() (service role) locks the award row, checks giver, recipient and the
--      period's budget, then writes the grant and, with points on, one reward ledger row.
--   4. Challenges (kudos_challenges, kudos_challenge_groups): created by admins; points on a
--      challenge only by super admins and owners. Audience everyone or groups; start and end
--      dates; evidence none / optional / required; claims per person.
--   5. kudos_challenge_claims: submitted (kudos_submit_challenge_claim(), service role: the window
--      on the database clock, the audience, the per-person limit, the evidence), reviewed once
--      (kudos_review_challenge_claim(): row lock, a second click gets acted = false and who acted;
--      approve pays one reward with points on), or withdrawn by the claimant while it waits.
--   6. kudos_challenge_admin_messages: the admins' Slack DMs about each claim (service role only),
--      redrawn after a review.
--   7. The private kudos-challenge-evidence bucket (5 MB; png, jpeg, webp, pdf): the claimant and
--      admins read a file; uploads go through the server (service role) only.

-- ---------------------------------------------------------------------------
-- 0. Helpers
-- ---------------------------------------------------------------------------

-- An active teammate who isn't a guest or a bot (people from other workspaces are never active).
create or replace function public.kudos_is_counted(p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.people p
    where p.id = p_person and p.is_active and not p.is_guest and not p.is_bot
  )
$$;

-- A counted teammate who is a Kudos admin: an owner (allowlisted email) or role admin /
-- super_admin. Mirrors isKudosAdminPerson() in src/lib/kudos/give.ts.
create or replace function public.kudos_is_admin_person(p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.people p
    where p.id = p_person and p.is_active and not p.is_guest and not p.is_bot
      and (
        (p.email is not null and exists (select 1 from public.admin_allowlist a where a.email = lower(p.email)))
        or exists (select 1 from public.people_giving_settings g where g.person_id = p.id and g.role in ('admin', 'super_admin'))
      )
  )
$$;

revoke execute on function public.kudos_is_counted(uuid) from public, anon, authenticated;
revoke execute on function public.kudos_is_admin_person(uuid) from public, anon, authenticated;
grant execute on function public.kudos_is_counted(uuid) to service_role;
grant execute on function public.kudos_is_admin_person(uuid) to service_role;

-- When an award's budget period containing p_at starts, in p_timezone. monthly / quarterly are
-- points_period_start()'s windows; yearly starts on Jan 1; manual starts at the last "Reset
-- budget" ('-infinity' before any). Mirrors awardWindow() in src/lib/awards/rules.ts.
create or replace function public.kudos_award_period_start(p_at timestamptz, p_timezone text, p_period text, p_reset_at timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case p_period
    when 'monthly' then public.points_period_start(p_at, p_timezone, 'monthly')
    when 'quarterly' then public.points_period_start(p_at, p_timezone, 'quarterly')
    when 'yearly' then date_trunc('year', (p_at at time zone coalesce(nullif(p_timezone, ''), 'Asia/Hebron'))::date::timestamp)
                       at time zone coalesce(nullif(p_timezone, ''), 'Asia/Hebron')
    when 'manual' then coalesce(p_reset_at, '-infinity'::timestamptz)
  end
$$;

-- ---------------------------------------------------------------------------
-- 1. Settings: the challenges cron's run marker
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists last_challenges_date date;

-- ---------------------------------------------------------------------------
-- 2. Groups
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists kudos_groups_name_idx on public.kudos_groups (lower(btrim(name)));

create table if not exists public.kudos_group_members (
  group_id uuid not null references public.kudos_groups (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (group_id, person_id)
);
create index if not exists kudos_group_members_person_idx on public.kudos_group_members (person_id);

-- Only counted teammates go in a group (or become an award's giver).
create or replace function public.kudos_counted_person_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.kudos_is_counted(new.person_id) then
    raise exception 'Only active teammates (not guests or bots) can be added';
  end if;
  return new;
end;
$$;
revoke execute on function public.kudos_counted_person_guard() from public, anon, authenticated;

drop trigger if exists kudos_group_members_guard on public.kudos_group_members;
create trigger kudos_group_members_guard before insert or update on public.kudos_group_members
  for each row execute function public.kudos_counted_person_guard();

-- ---------------------------------------------------------------------------
-- 3. Spot awards, their givers and grants
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_awards (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  -- A Slack emoji code (":trophy:") or an emoji character; empty = the default trophy.
  emoji text not null default '' check (char_length(emoji) <= 40),
  description text not null default '' check (char_length(description) <= 500),
  -- 0 = recognition only; otherwise 1-100,000 points (company-funded, only while points are on).
  points integer not null default 0 check (points = 0 or points between 1 and 100000),
  -- At most this many given per period (null = no cap).
  budget_count integer check (budget_count is null or budget_count between 1 and 1000),
  period text not null default 'quarterly' check (period in ('monthly', 'quarterly', 'yearly', 'manual')),
  -- "Reset budget" (manual period): the budget counts grants from here.
  budget_reset_at timestamptz,
  active boolean not null default true,
  archived_at timestamptz,
  sort_order integer not null default 0,
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (archived_at is null or not active)
);
-- Names are unique among awards that aren't archived (an archived award's name can be used again).
create unique index if not exists kudos_awards_name_idx on public.kudos_awards (lower(btrim(name))) where archived_at is null;

create table if not exists public.kudos_award_givers (
  award_id uuid not null references public.kudos_awards (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (award_id, person_id)
);
create index if not exists kudos_award_givers_person_idx on public.kudos_award_givers (person_id);

drop trigger if exists kudos_award_givers_guard on public.kudos_award_givers;
create trigger kudos_award_givers_guard before insert or update on public.kudos_award_givers
  for each row execute function public.kudos_counted_person_guard();

create table if not exists public.kudos_award_grants (
  id uuid primary key default gen_random_uuid(),
  award_id uuid not null references public.kudos_awards (id) on delete restrict,
  recipient_id uuid not null references public.people (id) on delete restrict,
  giver_id uuid not null references public.people (id) on delete restrict,
  message text not null check (char_length(btrim(message)) between 1 and 1000),
  -- The points it paid (0: recognition only, or points were off).
  points integer not null default 0 check (points between 0 and 100000),
  -- The budget period it counted against (null: a manual budget never reset).
  period_start timestamptz,
  -- The form's one-time key (a Slack view id, or the site form's key).
  request_key text not null unique check (request_key ~ '^[A-Za-z0-9._:-]{8,100}$'),
  slack_channel_id text check (slack_channel_id ~ '^[A-Z][A-Z0-9]{2,40}$'),
  slack_message_ts text check (slack_message_ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  created_at timestamptz not null default now(),
  check (recipient_id <> giver_id)
);
create index if not exists kudos_award_grants_award_idx on public.kudos_award_grants (award_id, created_at);
create index if not exists kudos_award_grants_recipient_idx on public.kudos_award_grants (recipient_id, created_at);
create index if not exists kudos_award_grants_created_idx on public.kudos_award_grants (created_at);

-- Grants are append-only: the only change ever made is adding the Slack card (channel + ts) once.
create or replace function public.kudos_award_grants_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'slack_channel_id' - 'slack_message_ts') is distinct from (to_jsonb(old) - 'slack_channel_id' - 'slack_message_ts')
     or (old.slack_message_ts is not null
         and (new.slack_channel_id, new.slack_message_ts) is distinct from (old.slack_channel_id, old.slack_message_ts)) then
    raise exception 'A given award is never changed (only its Slack card is added, once)';
  end if;
  return new;
end;
$$;
revoke execute on function public.kudos_award_grants_guard() from public, anon, authenticated;

drop trigger if exists kudos_award_grants_guard on public.kudos_award_grants;
create trigger kudos_award_grants_guard before update on public.kudos_award_grants
  for each row execute function public.kudos_award_grants_guard();
drop trigger if exists kudos_award_grants_no_delete on public.kudos_award_grants;
create trigger kudos_award_grants_no_delete before delete on public.kudos_award_grants
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_award_grants_no_truncate on public.kudos_award_grants;
create trigger kudos_award_grants_no_truncate before truncate on public.kudos_award_grants
  for each statement execute function public.kudos_append_only();

-- One reward per grant and per claim, whatever happens upstream (the ledger itself is unchanged).
create unique index if not exists kudos_points_ledger_one_award_reward_idx
  on public.points_ledger (source_id) where kind = 'reward' and source = 'award';
create unique index if not exists kudos_points_ledger_one_challenge_reward_idx
  on public.points_ledger (source_id) where kind = 'reward' and source = 'challenge';

-- ---------------------------------------------------------------------------
-- 4. Challenges and claims
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_challenges (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 2000),
  -- 0 = no points. Set by super admins and owners only; paid on approval while points are on.
  points integer not null default 0 check (points between 0 and 100000),
  evidence text not null default 'none' check (evidence in ('none', 'optional', 'required')),
  evidence_prompt text check (evidence_prompt is null or char_length(evidence_prompt) <= 300),
  audience text not null default 'everyone' check (audience in ('everyone', 'groups')),
  -- Claims are taken from starts_at (null = as soon as it's live) until ends_at (null = open-ended).
  starts_at timestamptz,
  ends_at timestamptz,
  max_claims_per_person integer not null default 1 check (max_claims_per_person between 1 and 100),
  status text not null default 'draft' check (status in ('draft', 'live', 'ended', 'archived')),
  -- Post the announcement (with "Submit a claim") in the kudos channel when it goes live.
  announce boolean not null default true,
  -- Post "X completed <challenge>" in the kudos channel when a claim is approved.
  post_completions boolean not null default false,
  slack_channel_id text check (slack_channel_id ~ '^[A-Z][A-Z0-9]{2,40}$'),
  slack_message_ts text check (slack_message_ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  live_at timestamptz,
  ended_at timestamptz,
  archived_at timestamptz,
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  -- Live or ended means it went live; a draft can also be archived without ever going live.
  check (status in ('draft', 'archived') or live_at is not null)
);
create index if not exists kudos_challenges_status_idx on public.kudos_challenges (status, ends_at);

create table if not exists public.kudos_challenge_groups (
  challenge_id uuid not null references public.kudos_challenges (id) on delete cascade,
  -- A group a challenge uses can't be deleted (kudos_delete_group() says which challenge).
  group_id uuid not null references public.kudos_groups (id) on delete restrict,
  primary key (challenge_id, group_id)
);
create index if not exists kudos_challenge_groups_group_idx on public.kudos_challenge_groups (group_id);

create table if not exists public.kudos_challenge_claims (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.kudos_challenges (id) on delete restrict,
  person_id uuid not null references public.people (id) on delete restrict,
  note text not null default '' check (char_length(note) <= 1000),
  evidence_url text check (evidence_url is null or (evidence_url ~ '^https://[^[:space:]<>|]+$' and char_length(evidence_url) <= 500)),
  -- An object in the private kudos-challenge-evidence bucket: claims/<person id>/<uuid>.<ext>.
  evidence_path text check (evidence_path is null or evidence_path ~ '^claims/[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp|pdf)$'),
  evidence_name text check (evidence_name is null or char_length(evidence_name) between 1 and 200),
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'withdrawn')),
  -- The points the approval paid (0: none, or points were off).
  points integer not null default 0 check (points between 0 and 100000),
  reviewed_by text check (reviewed_by is null or char_length(reviewed_by) between 1 and 320),
  reviewed_by_person_id uuid references public.people (id) on delete set null,
  review_note text check (review_note is null or char_length(review_note) <= 500),
  reviewed_at timestamptz,
  request_key text not null unique check (request_key ~ '^[A-Za-z0-9._:-]{8,100}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('approved', 'rejected')) = (reviewed_at is not null))
);
create index if not exists kudos_challenge_claims_challenge_idx on public.kudos_challenge_claims (challenge_id, person_id);
create index if not exists kudos_challenge_claims_person_idx on public.kudos_challenge_claims (person_id, created_at);
create index if not exists kudos_challenge_claims_status_idx on public.kudos_challenge_claims (status, created_at);
create index if not exists kudos_challenge_claims_reviewed_idx on public.kudos_challenge_claims (reviewed_at) where status = 'approved';

-- A claim is decided once: only a submitted claim moves (to approved, rejected or withdrawn), and
-- what was claimed never changes. Never deleted.
create or replace function public.kudos_challenge_claims_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The reviewer's person row was deleted (on delete set null): the only change a decided claim takes.
  if old.status <> 'submitted' and new.reviewed_by_person_id is null and old.reviewed_by_person_id is not null
     and (to_jsonb(new) - 'reviewed_by_person_id') = (to_jsonb(old) - 'reviewed_by_person_id') then
    return new;
  end if;
  if old.status <> 'submitted' or new.status not in ('approved', 'rejected', 'withdrawn') then
    raise exception 'This claim was already decided, so it can''t change';
  end if;
  if (new.challenge_id, new.person_id, new.note, new.evidence_url, new.evidence_path, new.evidence_name, new.request_key, new.created_at)
     is distinct from
     (old.challenge_id, old.person_id, old.note, old.evidence_url, old.evidence_path, old.evidence_name, old.request_key, old.created_at) then
    raise exception 'What was claimed never changes';
  end if;
  return new;
end;
$$;
revoke execute on function public.kudos_challenge_claims_guard() from public, anon, authenticated;

drop trigger if exists kudos_challenge_claims_guard on public.kudos_challenge_claims;
create trigger kudos_challenge_claims_guard before update on public.kudos_challenge_claims
  for each row execute function public.kudos_challenge_claims_guard();
drop trigger if exists kudos_challenge_claims_no_delete on public.kudos_challenge_claims;
create trigger kudos_challenge_claims_no_delete before delete on public.kudos_challenge_claims
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_challenge_claims_no_truncate on public.kudos_challenge_claims;
create trigger kudos_challenge_claims_no_truncate before truncate on public.kudos_challenge_claims
  for each statement execute function public.kudos_append_only();

-- The admins' Slack DMs about a claim (service role only), redrawn after a review.
create table if not exists public.kudos_challenge_admin_messages (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.kudos_challenge_claims (id) on delete cascade,
  channel text not null check (channel ~ '^[A-Z][A-Z0-9]{2,40}$'),
  ts text not null check (ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  created_at timestamptz not null default now(),
  unique (claim_id, channel)
);

-- ---------------------------------------------------------------------------
-- 5. Row level security: no anon; members read awards and grants (public, like kudos), the live
--    challenges they're in the audience of, and their own claims. Writes only through the
--    functions below (or the service role after the app's own checks).
-- ---------------------------------------------------------------------------

-- The signed-in teammate is in this challenge's audience (everyone, or one of its groups).
create or replace function public.kudos_in_challenge_audience(p_challenge uuid, p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.kudos_challenges c
    where c.id = p_challenge
      and (c.audience = 'everyone' or exists (
        select 1 from public.kudos_challenge_groups cg
        join public.kudos_group_members m on m.group_id = cg.group_id
        where cg.challenge_id = c.id and m.person_id = p_person
      ))
  )
$$;

-- What a member may see of a challenge: a live or ended one they're in the audience of, or one
-- they claimed. Members only (an active teammate signed in with their own email): a guest, someone
-- who left or a Google account with no person row sees none.
create or replace function public.kudos_challenge_visible(p_challenge uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_member() and public.my_person_id() is not null and (exists (
    select 1 from public.kudos_challenges c
    where c.id = p_challenge and c.status in ('live', 'ended')
      and public.kudos_in_challenge_audience(c.id, public.my_person_id())
  ) or exists (
    select 1 from public.kudos_challenge_claims x
    where x.challenge_id = p_challenge and x.person_id = public.my_person_id()
  ))
$$;

revoke execute on function public.kudos_in_challenge_audience(uuid, uuid) from public, anon, authenticated;
grant execute on function public.kudos_in_challenge_audience(uuid, uuid) to service_role;
revoke execute on function public.kudos_challenge_visible(uuid) from public, anon;
grant execute on function public.kudos_challenge_visible(uuid) to authenticated, service_role;

alter table public.kudos_groups enable row level security;
alter table public.kudos_group_members enable row level security;
alter table public.kudos_awards enable row level security;
alter table public.kudos_award_givers enable row level security;
alter table public.kudos_award_grants enable row level security;
alter table public.kudos_challenges enable row level security;
alter table public.kudos_challenge_groups enable row level security;
alter table public.kudos_challenge_claims enable row level security;
alter table public.kudos_challenge_admin_messages enable row level security;

revoke all on table public.kudos_groups from anon;
revoke all on table public.kudos_group_members from anon;
revoke all on table public.kudos_awards from anon;
revoke all on table public.kudos_award_givers from anon;
revoke all on table public.kudos_award_grants from anon;
revoke all on table public.kudos_challenges from anon;
revoke all on table public.kudos_challenge_groups from anon;
revoke all on table public.kudos_challenge_claims from anon;
revoke all on table public.kudos_challenge_admin_messages from anon;

revoke insert, update, delete, truncate on table public.kudos_groups from authenticated;
revoke insert, update, delete, truncate on table public.kudos_group_members from authenticated;
revoke insert, update, delete, truncate on table public.kudos_awards from authenticated;
revoke insert, update, delete, truncate on table public.kudos_award_givers from authenticated;
revoke insert, update, delete, truncate on table public.kudos_award_grants from authenticated;
revoke insert, update, delete, truncate on table public.kudos_challenges from authenticated;
revoke insert, update, delete, truncate on table public.kudos_challenge_groups from authenticated;
revoke insert, update, delete, truncate on table public.kudos_challenge_claims from authenticated;
revoke all on table public.kudos_challenge_admin_messages from authenticated;

drop policy if exists kudos_groups_select on public.kudos_groups;
create policy kudos_groups_select on public.kudos_groups
  for select to authenticated using (
    public.is_admin() or exists (select 1 from public.kudos_group_members m where m.group_id = kudos_groups.id and m.person_id = public.my_person_id())
  );

drop policy if exists kudos_group_members_select on public.kudos_group_members;
create policy kudos_group_members_select on public.kudos_group_members
  for select to authenticated using (public.is_admin() or person_id = public.my_person_id());

drop policy if exists kudos_awards_select on public.kudos_awards;
create policy kudos_awards_select on public.kudos_awards
  for select to authenticated using (public.is_member());

drop policy if exists kudos_award_givers_select on public.kudos_award_givers;
create policy kudos_award_givers_select on public.kudos_award_givers
  for select to authenticated using (public.is_admin() or person_id = public.my_person_id());

drop policy if exists kudos_award_grants_select on public.kudos_award_grants;
create policy kudos_award_grants_select on public.kudos_award_grants
  for select to authenticated using (public.is_member());

drop policy if exists kudos_challenges_select on public.kudos_challenges;
create policy kudos_challenges_select on public.kudos_challenges
  for select to authenticated using (public.is_admin() or public.kudos_challenge_visible(id));

drop policy if exists kudos_challenge_groups_select on public.kudos_challenge_groups;
create policy kudos_challenge_groups_select on public.kudos_challenge_groups
  for select to authenticated using (public.is_admin() or public.kudos_challenge_visible(challenge_id));

drop policy if exists kudos_challenge_claims_select on public.kudos_challenge_claims;
create policy kudos_challenge_claims_select on public.kudos_challenge_claims
  for select to authenticated using (public.is_admin() or person_id = public.my_person_id());

-- Service role only: RLS on, and the only policy matches no row.
drop policy if exists kudos_challenge_admin_messages_no_access on public.kudos_challenge_admin_messages;
create policy kudos_challenge_admin_messages_no_access on public.kudos_challenge_admin_messages
  for select to authenticated using (false);

-- ---------------------------------------------------------------------------
-- 6. Groups (admins, through their own session; or the service role after assertAdmin())
-- ---------------------------------------------------------------------------

-- p: {name, memberIds?: [uuid], actor?}. memberIds left out keeps the members. Returns the id.
create or replace function public.kudos_save_group(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The service role (the role PostgREST switched to, or its JWT claim), like points_config().
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_id uuid;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change groups' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Give the group a name (up to 60 characters)';
  end if;
  if exists (select 1 from public.kudos_groups g where lower(btrim(g.name)) = lower(v_name) and g.id is distinct from p_id) then
    raise exception 'There''s already a group called %', v_name;
  end if;
  if p_id is null then
    insert into public.kudos_groups (name, created_by) values (v_name, nullif(p ->> 'actor', '')) returning id into v_id;
  else
    update public.kudos_groups set name = v_name, updated_at = now() where id = p_id returning id into v_id;
    if v_id is null then
      raise exception 'That group doesn''t exist anymore';
    end if;
  end if;
  if p ? 'memberIds' then
    if jsonb_typeof(p -> 'memberIds') <> 'array' or jsonb_array_length(p -> 'memberIds') > 5000 then
      raise exception 'Pick at most 5,000 people';
    end if;
    delete from public.kudos_group_members where group_id = v_id
      and person_id not in (select x::uuid from jsonb_array_elements_text(p -> 'memberIds') x);
    insert into public.kudos_group_members (group_id, person_id)
    select distinct v_id, x::uuid from jsonb_array_elements_text(p -> 'memberIds') x
    on conflict do nothing;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.kudos_save_group(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_group(uuid, jsonb) to authenticated, service_role;

-- Deletes a group no draft, live or ended challenge is aimed at (naming the challenge otherwise);
-- archived challenges let go of it.
create or replace function public.kudos_delete_group(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  used text;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change groups' using errcode = '42501';
  end if;
  select c.title into used
  from public.kudos_challenge_groups cg join public.kudos_challenges c on c.id = cg.challenge_id
  where cg.group_id = p_id and c.status <> 'archived'
  order by c.created_at desc
  limit 1;
  if used is not null then
    raise exception 'The challenge "%" is aimed at this group, so it can''t be deleted', used;
  end if;
  delete from public.kudos_challenge_groups cg
  using public.kudos_challenges c
  where cg.group_id = p_id and c.id = cg.challenge_id and c.status = 'archived';
  delete from public.kudos_groups where id = p_id;
  return found;
end;
$$;

revoke execute on function public.kudos_delete_group(uuid) from public, anon;
grant execute on function public.kudos_delete_group(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Awards: saved by super admins and owners only (they create points)
-- ---------------------------------------------------------------------------

-- p: {name, emoji, description, points, budgetCount (null = no cap), period, active, giverIds?,
--     actor?}. giverIds left out keeps the givers. Archived awards can't change. Returns the id.
create or replace function public.kudos_save_award(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  a public.kudos_awards;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_points integer;
  v_budget integer;
  v_period text := coalesce(p ->> 'period', 'quarterly');
  v_id uuid;
begin
  if not trusted and not public.is_super_admin_user() then
    raise exception 'Only super admins can change awards' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Nothing to save';
  end if;
  if p_id is not null then
    select * into a from public.kudos_awards where id = p_id for update;
    if not found then
      raise exception 'That award doesn''t exist anymore';
    end if;
    if a.archived_at is not null then
      raise exception 'That award is archived, so it can''t change';
    end if;
  end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Give the award a name (up to 60 characters)';
  end if;
  if exists (select 1 from public.kudos_awards x where lower(btrim(x.name)) = lower(v_name) and x.archived_at is null and x.id is distinct from p_id) then
    raise exception 'There''s already an award called %', v_name;
  end if;
  if char_length(coalesce(p ->> 'description', '')) > 500 then
    raise exception 'Keep the description to 500 characters';
  end if;
  if char_length(btrim(coalesce(p ->> 'emoji', ''))) > 40 then
    raise exception 'The emoji is too long';
  end if;
  if jsonb_typeof(p -> 'points') is distinct from 'number' or (p ->> 'points')::numeric <> trunc((p ->> 'points')::numeric)
     or (p ->> 'points')::numeric < 0 or (p ->> 'points')::numeric > 100000 then
    raise exception 'Points are a whole number from 0 to 100,000 (0 = recognition only)';
  end if;
  v_points := (p ->> 'points')::integer;
  if p ? 'budgetCount' and jsonb_typeof(p -> 'budgetCount') <> 'null' then
    if jsonb_typeof(p -> 'budgetCount') <> 'number' or (p ->> 'budgetCount')::numeric <> trunc((p ->> 'budgetCount')::numeric)
       or (p ->> 'budgetCount')::numeric < 1 or (p ->> 'budgetCount')::numeric > 1000 then
      raise exception 'The budget is a whole number of awards from 1 to 1,000 per period (or no limit)';
    end if;
    v_budget := (p ->> 'budgetCount')::integer;
  end if;
  if v_period not in ('monthly', 'quarterly', 'yearly', 'manual') then
    raise exception 'Pick how often the budget resets: monthly, quarterly, yearly or manual';
  end if;

  if p_id is null then
    insert into public.kudos_awards (name, emoji, description, points, budget_count, period, active, sort_order, created_by)
    values (v_name, btrim(coalesce(p ->> 'emoji', '')), coalesce(p ->> 'description', ''), v_points, v_budget, v_period,
            coalesce((p ->> 'active')::boolean, true),
            coalesce((select max(x.sort_order) + 1 from public.kudos_awards x), 0),
            nullif(p ->> 'actor', ''))
    returning id into v_id;
  else
    update public.kudos_awards
       set name = v_name,
           emoji = btrim(coalesce(p ->> 'emoji', a.emoji)),
           description = coalesce(p ->> 'description', a.description),
           points = v_points,
           budget_count = v_budget,
           period = v_period,
           -- Switching to a manual budget starts it now (earlier grants don't count against it).
           budget_reset_at = case when v_period = 'manual' and a.period <> 'manual' then now() else a.budget_reset_at end,
           active = coalesce((p ->> 'active')::boolean, a.active),
           updated_at = now()
     where id = p_id;
    v_id := p_id;
  end if;

  if p ? 'giverIds' then
    if jsonb_typeof(p -> 'giverIds') <> 'array' or jsonb_array_length(p -> 'giverIds') > 1000 then
      raise exception 'Pick at most 1,000 givers';
    end if;
    delete from public.kudos_award_givers where award_id = v_id
      and person_id not in (select x::uuid from jsonb_array_elements_text(p -> 'giverIds') x);
    insert into public.kudos_award_givers (award_id, person_id)
    select distinct v_id, x::uuid from jsonb_array_elements_text(p -> 'giverIds') x
    on conflict do nothing;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.kudos_save_award(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_award(uuid, jsonb) to authenticated, service_role;

-- Archive (never given again; its grants stay) or "Reset budget" (manual period: the budget
-- counts from now). Super admins and owners. Returns {changed}.
create or replace function public.kudos_set_award_state(p_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  a public.kudos_awards;
begin
  if not trusted and not public.is_super_admin_user() then
    raise exception 'Only super admins can change awards' using errcode = '42501';
  end if;
  select * into a from public.kudos_awards where id = p_id for update;
  if not found then
    raise exception 'That award doesn''t exist anymore';
  end if;
  if p_action = 'archive' then
    if a.archived_at is not null then
      return jsonb_build_object('changed', false);
    end if;
    update public.kudos_awards set active = false, archived_at = now(), updated_at = now() where id = p_id;
  elsif p_action = 'reset_budget' then
    if a.archived_at is not null then
      raise exception 'That award is archived, so it can''t change';
    end if;
    if a.period <> 'manual' then
      raise exception 'Only a manual budget is reset by hand; this one resets on its own';
    end if;
    update public.kudos_awards set budget_reset_at = now(), updated_at = now() where id = p_id;
  else
    raise exception 'Unknown action: archive or reset_budget';
  end if;
  return jsonb_build_object('changed', true);
end;
$$;

revoke execute on function public.kudos_set_award_state(uuid, text) from public, anon;
grant execute on function public.kudos_set_award_state(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Giving an award (service role only: Slack after its signature check, the site after sign-in)
-- ---------------------------------------------------------------------------

-- One transaction, the award row locked (`for update`), so two gives at once are counted one
-- after the other against the budget. The award is active; the giver is a counted teammate who is
-- a delegated giver, an admin, a super admin or an owner; the recipient is a counted teammate and
-- not the giver; the period's budget has room. Then the grant and, while points are on and the
-- award has points, one reward ledger row (source award, source_id = the grant). The same key
-- again returns {given: false} with the first grant. Returns {given, grant, budgetLeft (null = no
-- cap)}.
create or replace function public.kudos_give_award(
  p_award uuid,
  p_giver uuid,
  p_recipient uuid,
  p_message text,
  p_key text,
  p_timezone text default 'Asia/Hebron'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  st public.settings;
  a public.kudos_awards;
  g public.kudos_award_grants;
  v_message text := btrim(coalesce(p_message, ''));
  v_start timestamptz;
  used integer;
  v_points integer;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9._:-]{8,100}$' then
    raise exception 'This form is out of date. Open it again';
  end if;
  -- One give at a time per award: a second waits here, then counts the first.
  select * into a from public.kudos_awards where id = p_award for update;
  if not found then
    raise exception 'That award doesn''t exist anymore';
  end if;
  select * into g from public.kudos_award_grants where request_key = p_key;
  if found then
    if g.giver_id <> p_giver or g.award_id <> a.id then
      raise exception 'This form is out of date. Open it again';
    end if;
    used := (select count(*) from public.kudos_award_grants x where x.award_id = a.id
             and x.created_at >= public.kudos_award_period_start(now(), p_timezone, a.period, a.budget_reset_at));
    return jsonb_build_object('given', false, 'grant', to_jsonb(g),
      'budgetLeft', case when a.budget_count is null then null else greatest(a.budget_count - used, 0) end);
  end if;
  if not a.active or a.archived_at is not null then
    raise exception 'The % award isn''t being given right now', a.name;
  end if;
  if not public.kudos_is_counted(p_giver) then
    raise exception 'Only teammates can give awards';
  end if;
  if not (public.kudos_is_admin_person(p_giver)
          or exists (select 1 from public.kudos_award_givers x where x.award_id = a.id and x.person_id = p_giver)) then
    raise exception 'You can''t give the % award. Ask a Kudos admin to add you as a giver', a.name;
  end if;
  if p_recipient = p_giver then
    raise exception 'You can''t give an award to yourself. Pick a teammate instead';
  end if;
  if not public.kudos_is_counted(p_recipient) then
    raise exception 'Awards go to active teammates only (not guests or bots)';
  end if;
  if char_length(v_message) not between 1 and 1000 then
    raise exception 'Say why they''re getting it (up to 1,000 characters)';
  end if;

  v_start := public.kudos_award_period_start(now(), p_timezone, a.period, a.budget_reset_at);
  if v_start is null then
    raise exception 'Unknown budget period';
  end if;
  used := (select count(*) from public.kudos_award_grants x where x.award_id = a.id and x.created_at >= v_start);
  if a.budget_count is not null and used >= a.budget_count then
    raise exception 'No % awards left %. The budget resets %', a.name,
      case a.period when 'monthly' then 'this month' when 'quarterly' then 'this quarter' when 'yearly' then 'this year' else 'until it''s reset' end,
      case a.period when 'manual' then 'when a super admin resets it' else 'at the start of the next period' end;
  end if;

  select * into st from public.settings where id;
  v_points := case when coalesce(st.points_enabled, false) then a.points else 0 end;
  insert into public.kudos_award_grants (award_id, recipient_id, giver_id, message, points, period_start, request_key)
  values (a.id, p_recipient, p_giver, v_message, v_points, nullif(v_start, '-infinity'::timestamptz), p_key)
  returning * into g;
  if v_points > 0 then
    insert into public.points_ledger (kind, person_id, amount, source, source_id)
    values ('reward', p_recipient, v_points, 'award', g.id);
  end if;
  return jsonb_build_object('given', true, 'grant', to_jsonb(g),
    'budgetLeft', case when a.budget_count is null then null else a.budget_count - used - 1 end);
end;
$$;

revoke execute on function public.kudos_give_award(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_give_award(uuid, uuid, uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Challenges (admins; points only by super admins and owners)
-- ---------------------------------------------------------------------------

-- p: {title, description, points?, evidence, evidencePrompt, audience, groupIds?, startsAt,
--     endsAt, maxClaimsPerPerson, announce, postCompletions, actor?}. points left out keeps the
-- saved points; a change of points needs a super admin or owner. Archived challenges can't change.
create or replace function public.kudos_save_challenge(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  c public.kudos_challenges;
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_points integer;
  v_evidence text := coalesce(p ->> 'evidence', 'none');
  v_audience text := coalesce(p ->> 'audience', 'everyone');
  v_starts timestamptz := nullif(p ->> 'startsAt', '')::timestamptz;
  v_ends timestamptz := nullif(p ->> 'endsAt', '')::timestamptz;
  v_max integer;
  v_id uuid;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change challenges' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Nothing to save';
  end if;
  if p_id is not null then
    select * into c from public.kudos_challenges where id = p_id for update;
    if not found then
      raise exception 'That challenge doesn''t exist anymore';
    end if;
    if c.status = 'archived' then
      raise exception 'That challenge is archived, so it can''t change';
    end if;
  end if;
  if char_length(v_title) not between 1 and 80 then
    raise exception 'Give the challenge a title (up to 80 characters)';
  end if;
  if char_length(coalesce(p ->> 'description', '')) > 2000 then
    raise exception 'Keep the description to 2,000 characters';
  end if;
  if p ? 'points' and jsonb_typeof(p -> 'points') <> 'null' then
    if jsonb_typeof(p -> 'points') <> 'number' or (p ->> 'points')::numeric <> trunc((p ->> 'points')::numeric)
       or (p ->> 'points')::numeric < 0 or (p ->> 'points')::numeric > 100000 then
      raise exception 'Points are a whole number from 0 to 100,000 (0 = no points)';
    end if;
    v_points := (p ->> 'points')::integer;
  else
    v_points := coalesce(c.points, 0);
  end if;
  if v_points is distinct from coalesce(c.points, 0) and not trusted and not public.is_super_admin_user() then
    raise exception 'Only super admins can put points on a challenge' using errcode = '42501';
  end if;
  if v_evidence not in ('none', 'optional', 'required') then
    raise exception 'Pick the evidence: none, optional or required';
  end if;
  if char_length(coalesce(p ->> 'evidencePrompt', '')) > 300 then
    raise exception 'Keep the evidence prompt to 300 characters';
  end if;
  if v_audience not in ('everyone', 'groups') then
    raise exception 'Pick who the challenge is for: everyone or groups';
  end if;
  if v_starts is not null and v_ends is not null and v_ends <= v_starts then
    raise exception 'The end date comes after the start date';
  end if;
  v_max := coalesce((p ->> 'maxClaimsPerPerson')::integer, c.max_claims_per_person, 1);
  if v_max not between 1 and 100 then
    raise exception 'Claims per person is a whole number from 1 to 100';
  end if;

  if p_id is null then
    insert into public.kudos_challenges (title, description, points, evidence, evidence_prompt, audience, starts_at, ends_at,
      max_claims_per_person, announce, post_completions, created_by)
    values (v_title, coalesce(p ->> 'description', ''), v_points, v_evidence, nullif(btrim(coalesce(p ->> 'evidencePrompt', '')), ''),
      v_audience, v_starts, v_ends, v_max, coalesce((p ->> 'announce')::boolean, true), coalesce((p ->> 'postCompletions')::boolean, false),
      nullif(p ->> 'actor', ''))
    returning id into v_id;
  else
    update public.kudos_challenges
       set title = v_title,
           description = coalesce(p ->> 'description', c.description),
           points = v_points,
           evidence = v_evidence,
           evidence_prompt = nullif(btrim(coalesce(p ->> 'evidencePrompt', '')), ''),
           audience = v_audience,
           starts_at = v_starts,
           ends_at = v_ends,
           max_claims_per_person = v_max,
           announce = coalesce((p ->> 'announce')::boolean, c.announce),
           post_completions = coalesce((p ->> 'postCompletions')::boolean, c.post_completions),
           updated_at = now()
     where id = p_id;
    v_id := p_id;
  end if;

  if v_audience = 'everyone' then
    delete from public.kudos_challenge_groups where challenge_id = v_id;
  elsif p ? 'groupIds' then
    if jsonb_typeof(p -> 'groupIds') <> 'array' or jsonb_array_length(p -> 'groupIds') > 100 then
      raise exception 'Pick at most 100 groups';
    end if;
    delete from public.kudos_challenge_groups where challenge_id = v_id
      and group_id not in (select x::uuid from jsonb_array_elements_text(p -> 'groupIds') x);
    insert into public.kudos_challenge_groups (challenge_id, group_id)
    select distinct v_id, x::uuid from jsonb_array_elements_text(p -> 'groupIds') x
    on conflict do nothing;
  end if;
  if v_audience = 'groups' and coalesce(c.status, 'draft') in ('live', 'ended')
     and not exists (select 1 from public.kudos_challenge_groups x where x.challenge_id = v_id) then
    raise exception 'Pick at least one group, or make it for everyone';
  end if;
  return v_id;
end;
$$;

revoke execute on function public.kudos_save_challenge(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_challenge(uuid, jsonb) to authenticated, service_role;

-- Go live (draft -> live), end (live -> ended) or archive (any -> archived). Admins. Returns
-- {changed, status}; the same status again changes nothing.
create or replace function public.kudos_set_challenge_status(p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  c public.kudos_challenges;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change challenges' using errcode = '42501';
  end if;
  select * into c from public.kudos_challenges where id = p_id for update;
  if not found then
    raise exception 'That challenge doesn''t exist anymore';
  end if;
  if c.status = p_status then
    return jsonb_build_object('changed', false, 'status', c.status);
  end if;
  if p_status = 'live' and c.status = 'draft' then
    if c.audience = 'groups' and not exists (select 1 from public.kudos_challenge_groups x where x.challenge_id = p_id) then
      raise exception 'Pick at least one group before it goes live';
    end if;
    if c.ends_at is not null and c.ends_at <= now() then
      raise exception 'Its end date has passed. Move it before it goes live';
    end if;
    update public.kudos_challenges set status = 'live', live_at = now(), updated_at = now() where id = p_id;
  elsif p_status = 'ended' and c.status = 'live' then
    update public.kudos_challenges set status = 'ended', ended_at = now(), updated_at = now() where id = p_id;
  elsif p_status = 'archived' then
    update public.kudos_challenges set status = 'archived', archived_at = now(), updated_at = now() where id = p_id;
  else
    raise exception 'A challenge that''s % can''t become %', c.status, p_status;
  end if;
  return jsonb_build_object('changed', true, 'status', p_status);
end;
$$;

revoke execute on function public.kudos_set_challenge_status(uuid, text) from public, anon;
grant execute on function public.kudos_set_challenge_status(uuid, text) to authenticated, service_role;

-- The daily run: every live challenge whose end date has passed (database clock) is ended.
-- Returns their ids. Service role.
create or replace function public.kudos_end_due_challenges()
returns uuid[]
language sql
security definer
set search_path = ''
as $$
  with ended as (
    update public.kudos_challenges
       set status = 'ended', ended_at = now(), updated_at = now()
     where status = 'live' and ends_at is not null and ends_at <= now()
    returning id
  )
  select coalesce(array_agg(id order by id), '{}'::uuid[]) from ended
$$;

revoke execute on function public.kudos_end_due_challenges() from public, anon, authenticated;
grant execute on function public.kudos_end_due_challenges() to service_role;

-- ---------------------------------------------------------------------------
-- 10. Claims (service role only, after the app matched the person: Slack's signature, sign-in)
-- ---------------------------------------------------------------------------

-- The person first (`for no key update`, like every person lock in the points functions: a
-- person's claims are counted one at a time), then the challenge `for share` (an end or edit
-- waits for this claim). The challenge is live and open on the database clock, the person is a
-- counted teammate in its audience, under its claims-per-person limit (submitted and approved
-- claims count; rejected and withdrawn ones don't), with evidence when it's required (a link, or a
-- file uploaded for them). The same key again returns {submitted: false} with the first claim.
create or replace function public.kudos_submit_challenge_claim(
  p_challenge uuid,
  p_person uuid,
  p_note text,
  p_evidence_url text,
  p_evidence_path text,
  p_evidence_name text,
  p_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who public.people;
  c public.kudos_challenges;
  x public.kudos_challenge_claims;
  v_note text := btrim(coalesce(p_note, ''));
  v_url text := nullif(btrim(coalesce(p_evidence_url, '')), '');
  v_path text := nullif(btrim(coalesce(p_evidence_path, '')), '');
  v_name text := nullif(btrim(coalesce(p_evidence_name, '')), '');
  taken integer;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9._:-]{8,100}$' then
    raise exception 'This form is out of date. Open it again';
  end if;
  select * into who from public.people where id = p_person for no key update;
  if not found or not who.is_active or who.is_guest or who.is_bot then
    raise exception 'Only teammates can claim challenges';
  end if;
  select * into x from public.kudos_challenge_claims where request_key = p_key;
  if found then
    if x.person_id <> p_person then
      raise exception 'This form is out of date. Open it again';
    end if;
    return jsonb_build_object('submitted', false, 'claim', to_jsonb(x));
  end if;
  select * into c from public.kudos_challenges where id = p_challenge for share;
  if not found then
    raise exception 'That challenge doesn''t exist';
  end if;
  if c.status <> 'live' then
    raise exception 'This challenge isn''t open for claims';
  end if;
  if now() < coalesce(c.starts_at, c.live_at) then
    raise exception 'This challenge hasn''t started yet';
  end if;
  if c.ends_at is not null and now() >= c.ends_at then
    raise exception 'This challenge has ended';
  end if;
  if not public.kudos_in_challenge_audience(c.id, p_person) then
    raise exception 'This challenge isn''t open to you';
  end if;
  taken := (select count(*) from public.kudos_challenge_claims y
            where y.challenge_id = c.id and y.person_id = p_person and y.status in ('submitted', 'approved'));
  if taken >= c.max_claims_per_person then
    raise exception '%', case when c.max_claims_per_person = 1 then 'You''ve already claimed this challenge'
      else format('You''ve already claimed this challenge %s times, the most it allows', c.max_claims_per_person) end;
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'Keep the note to 1,000 characters';
  end if;
  if c.evidence = 'none' and (v_url is not null or v_path is not null) then
    raise exception 'This challenge doesn''t take evidence';
  end if;
  if v_url is not null and (v_url !~ '^https://[^[:space:]<>|]+$' or char_length(v_url) > 500) then
    raise exception 'The link starts with https:// (up to 500 characters)';
  end if;
  -- A file is only ever one uploaded for this person (claims/<their id>/...).
  if v_path is not null and v_path !~ ('^claims/' || p_person::text || '/[0-9a-f-]{36}\.(png|jpg|webp|pdf)$') then
    raise exception 'That file isn''t yours. Upload it again';
  end if;
  if c.evidence = 'required' and v_url is null and v_path is null then
    raise exception 'This challenge needs evidence: add a link or a file';
  end if;
  insert into public.kudos_challenge_claims (challenge_id, person_id, note, evidence_url, evidence_path, evidence_name, request_key)
  values (c.id, p_person, v_note, v_url, v_path, case when v_path is null then null else left(coalesce(v_name, 'evidence'), 200) end, p_key)
  returning * into x;
  return jsonb_build_object('submitted', true, 'claim', to_jsonb(x));
end;
$$;

revoke execute on function public.kudos_submit_challenge_claim(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_submit_challenge_claim(uuid, uuid, text, text, text, text, text) to service_role;

-- Approve or reject a claim that's still submitted, from Slack or the site, by a counted Kudos
-- admin who isn't the claimant. The claim row is locked: of two clicks at once one acts and the
-- other gets {acted: false} with the claim as it is now (who reviewed it). Approve pays the
-- challenge's points once (a reward ledger row, source challenge, source_id = the claim) while
-- points are on; reject pays nothing and needs a reason.
create or replace function public.kudos_review_challenge_claim(
  p_claim uuid,
  p_admin uuid,
  p_decision text,
  p_note text,
  p_actor text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  st public.settings;
  x public.kudos_challenge_claims;
  c public.kudos_challenges;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_points integer := 0;
  v_actor text;
begin
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'Unknown decision: approve or reject';
  end if;
  if not public.kudos_is_admin_person(p_admin) then
    raise exception 'Only Kudos admins can review claims';
  end if;
  if char_length(coalesce(v_note, '')) > 500 then
    raise exception 'Keep the note to 500 characters';
  end if;
  -- One review per claim: a second click waits here, then sees the first one's result.
  select * into x from public.kudos_challenge_claims where id = p_claim for update;
  if not found then
    raise exception 'That claim doesn''t exist';
  end if;
  if x.status <> 'submitted' then
    return jsonb_build_object('acted', false, 'claim', to_jsonb(x));
  end if;
  if x.person_id = p_admin then
    raise exception 'You can''t review your own claim. Another admin will';
  end if;
  if p_decision = 'reject' and v_note is null then
    raise exception 'Say why it wasn''t approved';
  end if;
  select coalesce(nullif(btrim(coalesce(p_actor, '')), ''), p.email, p.display_name) into v_actor from public.people p where p.id = p_admin;
  if p_decision = 'approve' then
    select * into c from public.kudos_challenges where id = x.challenge_id;
    select * into st from public.settings where id;
    v_points := case when coalesce(st.points_enabled, false) then c.points else 0 end;
  end if;
  update public.kudos_challenge_claims
     set status = case p_decision when 'approve' then 'approved' else 'rejected' end,
         points = v_points,
         reviewed_by = left(v_actor, 320),
         reviewed_by_person_id = p_admin,
         review_note = v_note,
         reviewed_at = now(),
         updated_at = now()
   where id = x.id
  returning * into x;
  if v_points > 0 then
    insert into public.points_ledger (kind, person_id, amount, source, source_id)
    values ('reward', x.person_id, v_points, 'challenge', x.id);
  end if;
  return jsonb_build_object('acted', true, 'claim', to_jsonb(x));
end;
$$;

revoke execute on function public.kudos_review_challenge_claim(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_review_challenge_claim(uuid, uuid, text, text, text) to service_role;

-- The claimant takes back a claim that's still waiting. {withdrawn: false} once it was decided.
create or replace function public.kudos_withdraw_challenge_claim(p_claim uuid, p_person uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.kudos_challenge_claims;
begin
  select * into x from public.kudos_challenge_claims where id = p_claim for update;
  if not found or x.person_id <> p_person then
    raise exception 'Only the person who claimed it can withdraw this claim';
  end if;
  if x.status <> 'submitted' then
    return jsonb_build_object('withdrawn', false, 'claim', to_jsonb(x));
  end if;
  update public.kudos_challenge_claims set status = 'withdrawn', updated_at = now() where id = x.id returning * into x;
  return jsonb_build_object('withdrawn', true, 'claim', to_jsonb(x));
end;
$$;

revoke execute on function public.kudos_withdraw_challenge_claim(uuid, uuid) from public, anon, authenticated;
grant execute on function public.kudos_withdraw_challenge_claim(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 11. Evidence files: a private bucket; the claimant and admins read; the server uploads
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'kudos-challenge-evidence',
  'kudos-challenge-evidence',
  false,
  5242880,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
)
on conflict (id) do nothing;

-- Reads only (signed URLs are made with the reader's own session). No insert, update or delete
-- policy: uploads and clean-ups go through the server's service role after its own checks.
drop policy if exists kudos_challenge_evidence_select on storage.objects;
create policy kudos_challenge_evidence_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'kudos-challenge-evidence'
    and (
      public.is_admin()
      or exists (
        select 1 from public.kudos_challenge_claims x
        where x.evidence_path = objects.name and x.person_id = public.my_person_id()
      )
    )
  );
