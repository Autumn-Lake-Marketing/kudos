-- Kudos surveys: custom surveys (anonymous or attributed), onboarding check-ins (Day 7, 30, 60
-- and 90 after a start date) and pulse surveys (an eNPS question and question categories, monthly
-- or quarterly), sent and answered in Slack with the Kudos site as the fallback, plus an optional
-- points reward for finishing one. Repo file only: the PM applies it at ship time (see the
-- README). Additive: new kudos_* tables and functions, four settings columns, and the points
-- ledger gains the `reward` kind (with `source` / `source_id`), counted by points_available() and
-- points_balances() like a positive adjustment.
--
-- Anonymity (rules 1-6 in the README, each with a test):
--   1. An anonymous response row stores no person, no Slack id, no time or date and no request
--      key; nothing in it joins to completions, invites, the ledger or slack_event_receipts. Who
--      finished is in kudos_survey_completions; what they said is in kudos_survey_responses /
--      kudos_survey_answers; the two are written in one transaction and never linked.
--   2. Nobody selects anonymous response or answer rows (no policy). Results come only from
--      kudos_survey_results(), which answers "locked" until the round is closed (closed_at set,
--      after every answer in progress is saved) AND has at least settings.survey_min_responses
--      (never below 3) responses, then aggregates only.
--   3. The reward row is "survey round X, N points" (kind reward, source survey, source_id = the
--      round id, never a response id), written in the same transaction as the completion.
--   4-6. Handled in the app (no answers in logs; onboarding always attributed; exports).

-- ---------------------------------------------------------------------------
-- 1. Settings: surveys on/off, the anonymity threshold, the announcement channel, the cron day
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists surveys_enabled boolean not null default true,
  add column if not exists survey_min_responses integer not null default 3,
  add column if not exists surveys_channel_id text,
  add column if not exists last_surveys_date date;

alter table public.settings drop constraint if exists kudos_settings_survey_min_responses_check;
alter table public.settings add constraint kudos_settings_survey_min_responses_check
  check (survey_min_responses between 3 and 1000);
alter table public.settings drop constraint if exists kudos_settings_surveys_channel_check;
alter table public.settings add constraint kudos_settings_surveys_channel_check
  check (surveys_channel_id is null or surveys_channel_id ~ '^[CG][A-Z0-9]{6,}$');

comment on column public.settings.survey_min_responses is
  'Anonymous survey results stay locked until the round is closed and has at least this many responses (never below 3).';

-- What a signed-in teammate needs to know about surveys (settings itself stays admin-only).
create or replace function public.kudos_surveys_config()
returns table (surveys_enabled boolean, survey_min_responses integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.surveys_enabled, s.survey_min_responses
  from public.settings s
  where s.id and (
    -- The Slack integration and server code (the role PostgREST switched to, or its JWT claim).
    current_setting('role', true) = 'service_role'
    or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
    or public.is_member()
  )
$$;

revoke execute on function public.kudos_surveys_config() from public, anon;
grant execute on function public.kudos_surveys_config() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The ledger's reward kind: company-funded points that aren't kudos or a hand adjustment
-- ---------------------------------------------------------------------------

alter table public.points_ledger
  add column if not exists source text,
  add column if not exists source_id uuid;

-- The init migration's inline check (`kind in (...)`) is named points_ledger_kind_check.
alter table public.points_ledger drop constraint if exists points_ledger_kind_check;
alter table public.points_ledger add constraint points_ledger_kind_check
  check (kind in ('give', 'hold', 'release', 'spend', 'adjust', 'reward'));
-- A reward always says where it came from (a survey round today; awards and challenges later),
-- and nothing else carries a source. Its amount is positive (the amount check allows a negative
-- number only for adjust).
alter table public.points_ledger drop constraint if exists kudos_points_ledger_source_check;
alter table public.points_ledger add constraint kudos_points_ledger_source_check
  check (source is null or source in ('survey', 'award', 'challenge'));
alter table public.points_ledger drop constraint if exists kudos_points_ledger_reward_source_check;
alter table public.points_ledger add constraint kudos_points_ledger_reward_source_check
  check ((kind = 'reward') = (source is not null and source_id is not null));
-- One survey reward per person per round, whatever happens upstream.
create unique index if not exists kudos_points_ledger_one_survey_reward_idx
  on public.points_ledger (person_id, source_id) where kind = 'reward' and source = 'survey';

-- Earned points a person can still spend: gives + adjustments + rewards - holds + releases.
-- (Same signature; a spend finalizes a hold, so it doesn't change what's available.)
create or replace function public.points_available(p_person_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(
    case l.kind
      when 'give' then l.amount
      when 'adjust' then l.amount
      when 'reward' then l.amount
      when 'hold' then -l.amount
      when 'release' then l.amount
      else 0
    end), 0)::integer
  from public.points_ledger l
  where l.person_id = p_person_id
$$;

revoke execute on function public.points_available(uuid) from public, anon, authenticated;

-- Mirrors balanceOf() in src/lib/points/math.ts: earned = gives + adjustments + rewards; on hold =
-- holds - releases - spends; available = earned - on hold - spent. Security invoker (RLS applies).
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
           coalesce(sum(l.amount) filter (where l.kind in ('give', 'adjust', 'reward')), 0)::integer as earned,
           coalesce(sum(l.amount) filter (where l.kind = 'hold'), 0)::integer as holds,
           coalesce(sum(l.amount) filter (where l.kind = 'release'), 0)::integer as releases,
           coalesce(sum(l.amount) filter (where l.kind = 'spend'), 0)::integer as spent
    from public.points_ledger l
    group by l.person_id
  ) t
$$;

revoke execute on function public.points_balances() from public, anon;
grant execute on function public.points_balances() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Surveys, questions and audience
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_surveys (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('custom', 'pulse', 'onboarding')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  intro text not null default '' check (char_length(intro) <= 1000),
  anonymity text not null check (anonymity in ('anonymous', 'attributed')),
  audience text not null default 'everyone' check (audience in ('everyone', 'people')),
  -- 0 = no reward; points go in only while points are on.
  reward_points integer not null default 0 check (reward_points between 0 and 1000),
  -- Pulse: monthly or quarterly, on this day of the month (quarterly: the quarter's first month).
  cadence text check (cadence in ('monthly', 'quarterly')),
  cadence_day integer check (cadence_day between 1 and 28),
  -- Onboarding: days after the start date (the work anniversary date).
  onboarding_day integer check (onboarding_day in (7, 30, 60, 90)),
  -- Custom: when it's sent (null = when it's launched).
  opens_at timestamptz,
  close_after_days integer not null default 7 check (close_after_days between 1 and 30),
  -- Also post the Start button in the surveys channel (custom and pulse only).
  announce boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'live', 'archived')),
  created_by text check (char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  launched_at timestamptz,
  archived_at timestamptz,
  -- One person per round, so an onboarding check-in can't be anonymous.
  check (kind <> 'onboarding' or (anonymity = 'attributed' and audience = 'everyone' and not announce)),
  check ((kind = 'pulse') = (cadence is not null and cadence_day is not null)),
  check ((kind = 'onboarding') = (onboarding_day is not null)),
  check (kind = 'custom' or opens_at is null),
  check (status <> 'live' or launched_at is not null)
);
create index if not exists kudos_surveys_status_idx on public.kudos_surveys (status, created_at);

create table if not exists public.kudos_survey_questions (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.kudos_surveys (id) on delete cascade,
  position integer not null check (position between 0 and 14),
  -- enps: 0-10; scale: 1-5; single / multi: one or more of `options`; text: free text.
  type text not null check (type in ('enps', 'scale', 'single', 'multi', 'text')),
  prompt text not null check (char_length(btrim(prompt)) between 1 and 300),
  options jsonb not null default '[]'::jsonb
    check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) <= 10),
  required boolean not null default true,
  category text check (category is null or char_length(btrim(category)) between 1 and 40),
  unique (survey_id, position)
);
-- At most one eNPS question per survey.
create unique index if not exists kudos_survey_questions_one_enps_idx
  on public.kudos_survey_questions (survey_id) where type = 'enps';

create table if not exists public.kudos_survey_audience (
  survey_id uuid not null references public.kudos_surveys (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  primary key (survey_id, person_id)
);

-- ---------------------------------------------------------------------------
-- 4. Rounds, invites and completions (who was asked and who finished: never what they said)
-- ---------------------------------------------------------------------------

-- One per send: custom = one round ('once'); pulse = one per period ('2026-12', '2026-Q4');
-- onboarding = one per person per check-in ('p:<person id>:d30', person_id set).
create table if not exists public.kudos_survey_rounds (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.kudos_surveys (id) on delete restrict,
  round_key text not null check (round_key ~ '^[A-Za-z0-9:_-]{1,80}$'),
  person_id uuid references public.people (id) on delete restrict,
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  reminded_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (survey_id, round_key),
  check (closes_at > opens_at)
);
create index if not exists kudos_survey_rounds_open_idx on public.kudos_survey_rounds (closes_at) where closed_at is null;

create table if not exists public.kudos_survey_invites (
  round_id uuid not null references public.kudos_survey_rounds (id) on delete restrict,
  person_id uuid not null references public.people (id) on delete restrict,
  -- The Slack DM with the Start button (updated to "Done, thanks" after they answer).
  dm_channel text check (char_length(dm_channel) <= 40),
  dm_ts text check (char_length(dm_ts) <= 40),
  invited_at timestamptz not null default now(),
  primary key (round_id, person_id)
);
create index if not exists kudos_survey_invites_person_idx on public.kudos_survey_invites (person_id);

create table if not exists public.kudos_survey_completions (
  round_id uuid not null references public.kudos_survey_rounds (id) on delete restrict,
  person_id uuid not null references public.people (id) on delete restrict,
  -- The form's one-time key (a Slack view id or the site form's key). Never on the response.
  request_key text check (request_key ~ '^[A-Za-z0-9._:-]{8,100}$'),
  completed_at timestamptz not null default now(),
  primary key (round_id, person_id)
);
create index if not exists kudos_survey_completions_person_idx on public.kudos_survey_completions (person_id);

-- ---------------------------------------------------------------------------
-- 5. Responses and answers (what was said; for an anonymous survey, never who or when)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_survey_responses (
  -- Random, so the id says nothing about order.
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.kudos_survey_rounds (id) on delete restrict,
  -- Attributed surveys only (anonymous: both null; kudos_survey_responses_guard checks the survey).
  person_id uuid references public.people (id) on delete restrict,
  submitted_at timestamptz,
  check ((person_id is null) = (submitted_at is null))
);
create index if not exists kudos_survey_responses_round_idx on public.kudos_survey_responses (round_id);

create table if not exists public.kudos_survey_answers (
  response_id uuid not null references public.kudos_survey_responses (id) on delete restrict,
  question_id uuid not null references public.kudos_survey_questions (id) on delete restrict,
  number integer check (number between 0 and 10),
  choices text[] check (choices is null or cardinality(choices) between 1 and 10),
  text text check (text is null or char_length(text) between 1 and 2000),
  primary key (response_id, question_id),
  check (num_nonnulls(number, choices, text) = 1)
);
create index if not exists kudos_survey_answers_question_idx on public.kudos_survey_answers (question_id);

-- An anonymous survey's response has no person and no time; an attributed one has both.
create or replace function public.kudos_survey_responses_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  anon boolean;
begin
  select s.anonymity = 'anonymous' into anon
  from public.kudos_survey_rounds o
  join public.kudos_surveys s on s.id = o.survey_id
  where o.id = new.round_id;
  if anon is null then
    raise exception 'Unknown survey round';
  end if;
  if anon and (new.person_id is not null or new.submitted_at is not null) then
    raise exception 'An anonymous survey response never stores who answered or when';
  end if;
  if not anon and (new.person_id is null or new.submitted_at is null) then
    raise exception 'An attributed survey response stores who answered and when';
  end if;
  return new;
end;
$$;
revoke execute on function public.kudos_survey_responses_guard() from public, anon, authenticated;

drop trigger if exists kudos_survey_responses_guard on public.kudos_survey_responses;
create trigger kudos_survey_responses_guard before insert on public.kudos_survey_responses
  for each row execute function public.kudos_survey_responses_guard();

-- Responses, answers and completions are never changed or removed.
drop trigger if exists kudos_survey_responses_append_only on public.kudos_survey_responses;
create trigger kudos_survey_responses_append_only before update or delete on public.kudos_survey_responses
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_survey_responses_no_truncate on public.kudos_survey_responses;
create trigger kudos_survey_responses_no_truncate before truncate on public.kudos_survey_responses
  for each statement execute function public.kudos_append_only();
drop trigger if exists kudos_survey_answers_append_only on public.kudos_survey_answers;
create trigger kudos_survey_answers_append_only before update or delete on public.kudos_survey_answers
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_survey_answers_no_truncate on public.kudos_survey_answers;
create trigger kudos_survey_answers_no_truncate before truncate on public.kudos_survey_answers
  for each statement execute function public.kudos_append_only();
drop trigger if exists kudos_survey_completions_append_only on public.kudos_survey_completions;
create trigger kudos_survey_completions_append_only before update or delete on public.kudos_survey_completions
  for each row execute function public.kudos_append_only();
drop trigger if exists kudos_survey_completions_no_truncate on public.kudos_survey_completions;
create trigger kudos_survey_completions_no_truncate before truncate on public.kudos_survey_completions
  for each statement execute function public.kudos_append_only();

-- A round only opens for a live survey; an onboarding round is about exactly one person.
create or replace function public.kudos_survey_rounds_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.kudos_surveys;
begin
  select * into s from public.kudos_surveys where id = new.survey_id for share;
  if not found or s.status <> 'live' then
    raise exception 'Only a live survey can open a round';
  end if;
  if (s.kind = 'onboarding') <> (new.person_id is not null) then
    raise exception 'Only an onboarding check-in round is about one person';
  end if;
  return new;
end;
$$;
revoke execute on function public.kudos_survey_rounds_guard() from public, anon, authenticated;

drop trigger if exists kudos_survey_rounds_guard on public.kudos_survey_rounds;
create trigger kudos_survey_rounds_guard before insert on public.kudos_survey_rounds
  for each row execute function public.kudos_survey_rounds_guard();

-- Only counted teammates are invited (active, not a guest, not a bot), and only the round's
-- audience: the one person of an onboarding round, or the picked people.
create or replace function public.kudos_survey_invites_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.kudos_survey_rounds;
  s public.kudos_surveys;
begin
  if not exists (
    select 1 from public.people p
    where p.id = new.person_id and p.is_active and not p.is_guest and not p.is_bot
  ) then
    raise exception 'Only teammates can be asked to answer a survey';
  end if;
  select * into o from public.kudos_survey_rounds where id = new.round_id;
  select * into s from public.kudos_surveys where id = o.survey_id;
  if o.person_id is not null and o.person_id <> new.person_id then
    raise exception 'An onboarding check-in only goes to its own person';
  end if;
  if s.audience = 'people' and not exists (
    select 1 from public.kudos_survey_audience a where a.survey_id = s.id and a.person_id = new.person_id
  ) then
    raise exception 'That person isn''t in this survey''s audience';
  end if;
  return new;
end;
$$;
revoke execute on function public.kudos_survey_invites_guard() from public, anon, authenticated;

drop trigger if exists kudos_survey_invites_guard on public.kudos_survey_invites;
create trigger kudos_survey_invites_guard before insert on public.kudos_survey_invites
  for each row execute function public.kudos_survey_invites_guard();

-- ---------------------------------------------------------------------------
-- 6. Row level security: no anon grants; members read only what they were invited to
-- ---------------------------------------------------------------------------

-- The signed-in teammate was invited to (or answered) a round of this survey / this round.
create or replace function public.kudos_survey_invited(p_survey_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.kudos_survey_invites i
    join public.kudos_survey_rounds o on o.id = i.round_id
    where o.survey_id = p_survey_id and i.person_id = public.my_person_id()
  ) or exists (
    select 1
    from public.kudos_survey_completions c
    join public.kudos_survey_rounds o on o.id = c.round_id
    where o.survey_id = p_survey_id and c.person_id = public.my_person_id()
  )
$$;

create or replace function public.kudos_survey_round_invited(p_round_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.kudos_survey_invites i
    where i.round_id = p_round_id and i.person_id = public.my_person_id()
  ) or exists (
    select 1 from public.kudos_survey_completions c
    where c.round_id = p_round_id and c.person_id = public.my_person_id()
  )
$$;

revoke execute on function public.kudos_survey_invited(uuid) from public, anon;
revoke execute on function public.kudos_survey_round_invited(uuid) from public, anon;
grant execute on function public.kudos_survey_invited(uuid) to authenticated, service_role;
grant execute on function public.kudos_survey_round_invited(uuid) to authenticated, service_role;

alter table public.kudos_surveys enable row level security;
alter table public.kudos_survey_questions enable row level security;
alter table public.kudos_survey_audience enable row level security;
alter table public.kudos_survey_rounds enable row level security;
alter table public.kudos_survey_invites enable row level security;
alter table public.kudos_survey_completions enable row level security;
alter table public.kudos_survey_responses enable row level security;
alter table public.kudos_survey_answers enable row level security;

revoke all on table public.kudos_surveys from anon;
revoke all on table public.kudos_survey_questions from anon;
revoke all on table public.kudos_survey_audience from anon;
revoke all on table public.kudos_survey_rounds from anon;
revoke all on table public.kudos_survey_invites from anon;
revoke all on table public.kudos_survey_completions from anon;
revoke all on table public.kudos_survey_responses from anon;
revoke all on table public.kudos_survey_answers from anon;

-- Signed-in users only read (and only what the policies below allow). Every write goes through
-- the functions below or the service role (the cron and Slack, after their own checks).
revoke insert, update, delete, truncate on table public.kudos_surveys from authenticated;
revoke insert, update, delete, truncate on table public.kudos_survey_questions from authenticated;
revoke insert, update, delete, truncate on table public.kudos_survey_audience from authenticated;
revoke insert, update, delete, truncate on table public.kudos_survey_rounds from authenticated;
revoke insert, update, delete, truncate on table public.kudos_survey_invites from authenticated;
revoke insert, update, delete, truncate on table public.kudos_survey_completions from authenticated;
revoke insert, update, delete, truncate on table public.kudos_survey_responses from authenticated;
revoke insert, update, delete, truncate on table public.kudos_survey_answers from authenticated;

drop policy if exists kudos_surveys_select on public.kudos_surveys;
create policy kudos_surveys_select on public.kudos_surveys
  for select to authenticated using (public.is_admin() or public.kudos_survey_invited(id));

drop policy if exists kudos_survey_questions_select on public.kudos_survey_questions;
create policy kudos_survey_questions_select on public.kudos_survey_questions
  for select to authenticated using (public.is_admin() or public.kudos_survey_invited(survey_id));

drop policy if exists kudos_survey_audience_select on public.kudos_survey_audience;
create policy kudos_survey_audience_select on public.kudos_survey_audience
  for select to authenticated using (public.is_admin());

drop policy if exists kudos_survey_rounds_select on public.kudos_survey_rounds;
create policy kudos_survey_rounds_select on public.kudos_survey_rounds
  for select to authenticated using (public.is_admin() or public.kudos_survey_round_invited(id));

drop policy if exists kudos_survey_invites_select on public.kudos_survey_invites;
create policy kudos_survey_invites_select on public.kudos_survey_invites
  for select to authenticated using (public.is_admin() or person_id = public.my_person_id());

drop policy if exists kudos_survey_completions_select on public.kudos_survey_completions;
create policy kudos_survey_completions_select on public.kudos_survey_completions
  for select to authenticated using (public.is_admin() or person_id = public.my_person_id());

-- Attributed responses only (person_id is set exactly when the survey is attributed). Anonymous
-- rows have no policy at all: nobody signed in selects them, results come from
-- kudos_survey_results(). Members never read responses or answers.
drop policy if exists kudos_survey_responses_select_attributed on public.kudos_survey_responses;
create policy kudos_survey_responses_select_attributed on public.kudos_survey_responses
  for select to authenticated using (public.is_admin() and person_id is not null);

drop policy if exists kudos_survey_answers_select_attributed on public.kudos_survey_answers;
create policy kudos_survey_answers_select_attributed on public.kudos_survey_answers
  for select to authenticated using (
    public.is_admin() and exists (
      select 1 from public.kudos_survey_responses r where r.id = response_id and r.person_id is not null
    )
  );

-- ---------------------------------------------------------------------------
-- 7. Saving a survey (admins; a reward needs a super admin or owner)
-- ---------------------------------------------------------------------------

-- p: {kind (new surveys only), title, intro, anonymity, audience, audienceIds?, rewardPoints?,
--     cadence, cadenceDay, onboardingDay, opensAt, closeAfterDays, announce, actor?,
--     questions?: [{type, prompt, options, required, category}]}
-- Left out: rewardPoints keeps the saved reward; questions keeps the saved questions;
-- audienceIds keeps the saved people. Called with the admin's own session (is_admin(), and
-- is_super_admin_user() to change the reward) or by the service role after the app checked.
-- Once a round has been sent, its anonymity can't change; once someone answered, its questions
-- (the same questions sent again are kept as they are, ids and all). A live survey keeps at least
-- one question and, sent to picked people, at least one person.
create or replace function public.kudos_save_survey(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The service role (the role PostgREST switched to, or its JWT claim), like points_config().
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  s public.kudos_surveys;
  answered boolean := false;
  sent boolean := false;
  v_kind text;
  v_anonymity text;
  v_audience text;
  v_reward integer;
  v_cadence text;
  v_cadence_day integer;
  v_onboarding_day integer;
  v_opens timestamptz;
  v_close_days integer;
  v_announce boolean;
  v_id uuid;
  q jsonb;
  o jsonb;
  qs jsonb := '[]'::jsonb;
  i integer := 0;
  enps integer := 0;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change surveys' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Nothing to save';
  end if;
  if p_id is not null then
    select * into s from public.kudos_surveys where id = p_id for update;
    if not found then
      raise exception 'That survey doesn''t exist anymore';
    end if;
    if s.status = 'archived' then
      raise exception 'That survey is archived, so it can''t change';
    end if;
    answered := exists (
      select 1 from public.kudos_survey_completions c
      join public.kudos_survey_rounds o on o.id = c.round_id
      where o.survey_id = p_id
    );
    sent := exists (select 1 from public.kudos_survey_rounds o where o.survey_id = p_id);
  end if;

  v_kind := coalesce(s.kind, p->>'kind');
  if v_kind is null or v_kind not in ('custom', 'pulse', 'onboarding') then
    raise exception 'Pick a survey type: custom, pulse or onboarding';
  end if;
  v_anonymity := case when v_kind = 'onboarding' then 'attributed' else coalesce(p->>'anonymity', s.anonymity, 'anonymous') end;
  if v_anonymity not in ('anonymous', 'attributed') then
    raise exception 'Pick anonymous or attributed';
  end if;
  -- Once a round went out, its DM and form already told people who sees their answers.
  if sent and v_anonymity <> s.anonymity then
    raise exception 'This survey has been sent, so it can''t change between anonymous and attributed';
  end if;
  v_audience := case when v_kind = 'onboarding' then 'everyone' else coalesce(p->>'audience', s.audience, 'everyone') end;
  if v_audience not in ('everyone', 'people') then
    raise exception 'Pick who gets the survey';
  end if;

  if p ? 'rewardPoints' and jsonb_typeof(p->'rewardPoints') <> 'null' then
    if jsonb_typeof(p->'rewardPoints') <> 'number' or (p->>'rewardPoints')::numeric <> trunc((p->>'rewardPoints')::numeric) then
      raise exception 'The reward is a whole number of points from 0 to 1,000';
    end if;
    v_reward := (p->>'rewardPoints')::numeric;
  else
    v_reward := coalesce(s.reward_points, 0);
  end if;
  if v_reward < 0 or v_reward > 1000 then
    raise exception 'The reward is a whole number of points from 0 to 1,000';
  end if;
  if v_reward is distinct from coalesce(s.reward_points, 0) and not trusted and not public.is_super_admin_user() then
    raise exception 'Only super admins can set a survey reward' using errcode = '42501';
  end if;

  v_cadence := case when v_kind = 'pulse' then coalesce(p->>'cadence', 'monthly') end;
  v_cadence_day := case when v_kind = 'pulse' then coalesce((p->>'cadenceDay')::integer, 1) end;
  v_onboarding_day := case when v_kind = 'onboarding' then (p->>'onboardingDay')::integer end;
  if v_kind = 'onboarding' and (v_onboarding_day is null or v_onboarding_day not in (7, 30, 60, 90)) then
    raise exception 'Pick the check-in day: 7, 30, 60 or 90';
  end if;
  v_opens := case when v_kind = 'custom' then nullif(p->>'opensAt', '')::timestamptz end;
  v_close_days := coalesce((p->>'closeAfterDays')::integer, s.close_after_days, case when v_kind = 'onboarding' then 3 else 7 end);
  v_announce := v_kind <> 'onboarding' and coalesce((p->>'announce')::boolean, s.announce, false);

  if p_id is null then
    insert into public.kudos_surveys (kind, title, intro, anonymity, audience, reward_points, cadence, cadence_day,
      onboarding_day, opens_at, close_after_days, announce, created_by)
    values (v_kind, btrim(coalesce(p->>'title', '')), coalesce(p->>'intro', ''), v_anonymity, v_audience, v_reward,
      v_cadence, v_cadence_day, v_onboarding_day, v_opens, v_close_days, v_announce, nullif(p->>'actor', ''))
    returning id into v_id;
  else
    update public.kudos_surveys
       set title = btrim(coalesce(p->>'title', s.title)),
           intro = coalesce(p->>'intro', s.intro),
           anonymity = v_anonymity,
           audience = v_audience,
           reward_points = v_reward,
           cadence = v_cadence,
           cadence_day = v_cadence_day,
           onboarding_day = v_onboarding_day,
           opens_at = v_opens,
           close_after_days = v_close_days,
           announce = v_announce,
           updated_at = now()
     where id = p_id;
    v_id := p_id;
  end if;

  if v_audience = 'people' and p ? 'audienceIds' then
    if jsonb_typeof(p->'audienceIds') <> 'array' or jsonb_array_length(p->'audienceIds') > 1000 then
      raise exception 'Pick at most 1,000 people';
    end if;
    delete from public.kudos_survey_audience where survey_id = v_id;
    insert into public.kudos_survey_audience (survey_id, person_id)
    select distinct v_id, x::uuid from jsonb_array_elements_text(p->'audienceIds') x
    on conflict do nothing;
  elsif v_audience = 'everyone' then
    delete from public.kudos_survey_audience where survey_id = v_id;
  end if;

  if v_audience = 'people' and coalesce(s.status, 'draft') = 'live'
     and not exists (select 1 from public.kudos_survey_audience a where a.survey_id = v_id) then
    raise exception 'Pick at least one person, or send it to everyone';
  end if;

  if p ? 'questions' then
    if jsonb_typeof(p->'questions') <> 'array' or jsonb_array_length(p->'questions') > 15 then
      raise exception 'A survey has at most 15 questions';
    end if;
    -- Checked and tidied first...
    for q in select * from jsonb_array_elements(p->'questions') loop
      if q->>'type' not in ('enps', 'scale', 'single', 'multi', 'text') then
        raise exception 'Question %: pick a question type', i + 1;
      end if;
      if char_length(btrim(coalesce(q->>'prompt', ''))) not between 1 and 300 then
        raise exception 'Question %: write the question (up to 300 characters)', i + 1;
      end if;
      if q->>'type' = 'enps' then
        enps := enps + 1;
        if enps > 1 then
          raise exception 'A survey has at most one eNPS question';
        end if;
      end if;
      o := coalesce(q->'options', '[]'::jsonb);
      if jsonb_typeof(o) <> 'array' then
        raise exception 'Question %: the choices are a list', i + 1;
      end if;
      if q->>'type' in ('single', 'multi') then
        if jsonb_array_length(o) not between 2 and 10 then
          raise exception 'Question %: give 2 to 10 choices', i + 1;
        end if;
        if exists (select 1 from jsonb_array_elements(o) e where jsonb_typeof(e) <> 'string' or char_length(btrim(e #>> '{}')) not between 1 and 75)
           or (select count(distinct btrim(e #>> '{}')) from jsonb_array_elements(o) e) <> jsonb_array_length(o) then
          raise exception 'Question %: each choice is 1 to 75 characters, and no two are the same', i + 1;
        end if;
        o := (select jsonb_agg(btrim(x.e #>> '{}') order by x.n) from jsonb_array_elements(o) with ordinality as x(e, n));
      elsif jsonb_array_length(o) > 0 then
        raise exception 'Question %: only choice questions have choices', i + 1;
      end if;
      qs := qs || jsonb_build_array(jsonb_build_object(
        'type', q->>'type',
        'prompt', btrim(q->>'prompt'),
        'options', o,
        'required', coalesce((q->>'required')::boolean, true),
        'category', nullif(btrim(coalesce(q->>'category', '')), '')
      ));
      i := i + 1;
    end loop;
    -- ...then replaced only if they changed: the same questions keep their ids, which forms that
    -- are already open carry (a stale form is refused, never saved without its answers).
    if qs is distinct from (
      select coalesce(jsonb_agg(jsonb_build_object('type', x.type, 'prompt', x.prompt, 'options', x.options, 'required', x.required, 'category', x.category) order by x.position), '[]'::jsonb)
      from public.kudos_survey_questions x where x.survey_id = v_id
    ) then
      if answered then
        raise exception 'Someone has already answered, so the questions can''t change';
      end if;
      if coalesce(s.status, 'draft') = 'live' and jsonb_array_length(qs) = 0 then
        raise exception 'A live survey needs at least one question';
      end if;
      delete from public.kudos_survey_questions where survey_id = v_id;
      insert into public.kudos_survey_questions (survey_id, position, type, prompt, options, required, category)
      select v_id, (x.n - 1)::integer, x.q->>'type', x.q->>'prompt', x.q->'options', (x.q->>'required')::boolean, x.q->>'category'
      from jsonb_array_elements(qs) with ordinality as x(q, n);
    end if;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.kudos_save_survey(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_survey(uuid, jsonb) to authenticated, service_role;

-- Launch (draft -> live) or archive (draft / live -> archived; open rounds close). Admins.
-- Returns {changed, status}; the same status again changes nothing.
create or replace function public.kudos_set_survey_status(p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The service role (the role PostgREST switched to, or its JWT claim), like points_config().
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  s public.kudos_surveys;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change surveys' using errcode = '42501';
  end if;
  select * into s from public.kudos_surveys where id = p_id for update;
  if not found then
    raise exception 'That survey doesn''t exist anymore';
  end if;
  if s.status = p_status then
    return jsonb_build_object('changed', false, 'status', s.status);
  end if;
  if p_status = 'live' and s.status = 'draft' then
    if not exists (select 1 from public.kudos_survey_questions q where q.survey_id = p_id) then
      raise exception 'Add at least one question before launching';
    end if;
    if s.audience = 'people' and not exists (select 1 from public.kudos_survey_audience a where a.survey_id = p_id) then
      raise exception 'Pick at least one person before launching';
    end if;
    update public.kudos_surveys set status = 'live', launched_at = now(), updated_at = now() where id = p_id;
  elsif p_status = 'archived' then
    update public.kudos_survey_rounds set closed_at = now() where survey_id = p_id and closed_at is null;
    update public.kudos_surveys set status = 'archived', archived_at = now(), updated_at = now() where id = p_id;
  else
    raise exception 'A % survey can''t become %', s.status, p_status;
  end if;
  return jsonb_build_object('changed', true, 'status', p_status);
end;
$$;

revoke execute on function public.kudos_set_survey_status(uuid, text) from public, anon;
grant execute on function public.kudos_set_survey_status(uuid, text) to authenticated, service_role;

-- "Close now" (admins) and the cron's close. Waits for answers being saved (they hold the round
-- `for share`), so nothing lands after it. True only for the call that closed it.
create or replace function public.kudos_close_survey_round(p_round_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The service role (the role PostgREST switched to, or its JWT claim), like points_config().
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  done boolean;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can close a survey' using errcode = '42501';
  end if;
  update public.kudos_survey_rounds set closed_at = now() where id = p_round_id and closed_at is null
  returning true into done;
  return coalesce(done, false);
end;
$$;

revoke execute on function public.kudos_close_survey_round(uuid) from public, anon;
grant execute on function public.kudos_close_survey_round(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Answering (service role only: Slack after its signature check, the site after sign-in)
-- ---------------------------------------------------------------------------

-- One transaction: the round is open and the survey live, the person is a counted teammate who
-- was asked (invited, or in the audience), not done yet (a repeat returns submitted false and
-- writes nothing: no second response, no second reward), and the answers fit the questions. Then
-- the completion (who finished), the response (what they said; who and when only if attributed)
-- and, with a reward while points are on, the reward ledger row (source survey, source_id = the
-- round). p_answers: {"<question id>": 7 | "a choice" | ["a", "b"] | "text"}. Error messages name
-- the question's number, never an answer.
create or replace function public.kudos_submit_survey_response(p_round uuid, p_person uuid, p_answers jsonb, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  st public.settings;
  who public.people;
  o public.kudos_survey_rounds;
  s public.kudos_surveys;
  q public.kudos_survey_questions;
  v jsonb;
  n numeric;
  t text;
  resp uuid;
  reward integer := 0;
  lo integer;
  hi integer;
begin
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'Send the answers as an object';
  end if;
  if p_key is null or p_key !~ '^[A-Za-z0-9._:-]{8,100}$' then
    raise exception 'This form is out of date. Open the survey again';
  end if;
  select * into st from public.settings where id;
  if not coalesce(st.surveys_enabled, false) then
    raise exception 'Surveys are turned off right now';
  end if;
  -- The person first (every person lock in the points functions is `for no key update`), then
  -- the survey and the round `for share`, so a save or a close waits until this answer is saved.
  select * into who from public.people where id = p_person for no key update;
  if not found or not who.is_active or who.is_guest or who.is_bot then
    raise exception 'Only teammates can answer surveys';
  end if;
  select * into o from public.kudos_survey_rounds where id = p_round;
  if not found then
    raise exception 'That survey doesn''t exist';
  end if;
  -- The survey `for share` (a save of its anonymity or questions, or an archive, waits for this
  -- answer), then the round `for share` (a close waits too): survey before round, the order
  -- kudos_set_survey_status() uses.
  select * into s from public.kudos_surveys where id = o.survey_id for share;
  select * into o from public.kudos_survey_rounds where id = p_round for share;
  if s.status <> 'live' or o.closed_at is not null or now() >= o.closes_at or now() < o.opens_at then
    raise exception 'This survey has closed';
  end if;
  if o.person_id is not null then
    if o.person_id <> p_person then
      raise exception 'This survey isn''t for you';
    end if;
  elsif not exists (select 1 from public.kudos_survey_invites i where i.round_id = o.id and i.person_id = p_person)
    and not (s.audience = 'everyone'
      or exists (select 1 from public.kudos_survey_audience a where a.survey_id = s.id and a.person_id = p_person)) then
    raise exception 'This survey isn''t for you';
  end if;

  -- Who finished (once per person per round).
  insert into public.kudos_survey_completions (round_id, person_id, request_key)
  values (o.id, p_person, p_key)
  on conflict do nothing;
  if not found then
    return jsonb_build_object('submitted', false, 'rewardPoints', 0);
  end if;
  -- A form opened before the questions changed sends ids that no longer exist: say so before any
  -- per-question check (the transaction rolls back, completion included).
  if exists (
    select 1 from jsonb_object_keys(p_answers) k
    where not exists (select 1 from public.kudos_survey_questions q2 where q2.survey_id = s.id and q2.id::text = k)
  ) then
    raise exception 'This survey changed since you opened it. Open it again';
  end if;

  -- What they said: anonymous = no person, no time (the guard trigger checks it too).
  if s.anonymity = 'attributed' then
    insert into public.kudos_survey_responses (round_id, person_id, submitted_at) values (o.id, p_person, now()) returning id into resp;
  else
    insert into public.kudos_survey_responses (round_id) values (o.id) returning id into resp;
  end if;

  for q in select * from public.kudos_survey_questions where survey_id = s.id order by position loop
    v := p_answers -> q.id::text;
    if v is null or jsonb_typeof(v) = 'null'
       or (jsonb_typeof(v) = 'string' and btrim(v #>> '{}') = '')
       or (jsonb_typeof(v) = 'array' and jsonb_array_length(v) = 0) then
      if q.required then
        raise exception 'Question % needs an answer', q.position + 1;
      end if;
      continue;
    end if;
    if q.type in ('enps', 'scale') then
      lo := case when q.type = 'enps' then 0 else 1 end;
      hi := case when q.type = 'enps' then 10 else 5 end;
      if jsonb_typeof(v) <> 'number' then
        raise exception 'Question %: pick a number from % to %', q.position + 1, lo, hi;
      end if;
      n := (v #>> '{}')::numeric;
      if n <> trunc(n) or n < lo or n > hi then
        raise exception 'Question %: pick a number from % to %', q.position + 1, lo, hi;
      end if;
      insert into public.kudos_survey_answers (response_id, question_id, number) values (resp, q.id, n::integer);
    elsif q.type = 'single' then
      if jsonb_typeof(v) <> 'string' or not (q.options ? (v #>> '{}')) then
        raise exception 'Question %: pick one of the choices', q.position + 1;
      end if;
      insert into public.kudos_survey_answers (response_id, question_id, choices) values (resp, q.id, array[v #>> '{}']);
    elsif q.type = 'multi' then
      if jsonb_typeof(v) <> 'array'
         or exists (select 1 from jsonb_array_elements(v) e where jsonb_typeof(e) <> 'string' or not (q.options ? (e #>> '{}')))
         or (select count(distinct e #>> '{}') from jsonb_array_elements(v) e) <> jsonb_array_length(v) then
        raise exception 'Question %: pick from the choices', q.position + 1;
      end if;
      -- Stored in the question's order.
      insert into public.kudos_survey_answers (response_id, question_id, choices)
      values (resp, q.id, array(
        select x.c from jsonb_array_elements_text(q.options) with ordinality as x(c, ord)
        where v ? x.c order by x.ord
      ));
    else
      if jsonb_typeof(v) <> 'string' then
        raise exception 'Question %: write your answer as text', q.position + 1;
      end if;
      t := btrim(v #>> '{}');
      if char_length(t) > 2000 then
        raise exception 'Question %: keep it to 2,000 characters', q.position + 1;
      end if;
      insert into public.kudos_survey_answers (response_id, question_id, text) values (resp, q.id, t);
    end if;
  end loop;

  -- The reward: company-funded, never anyone's giving allowance. "Survey round X, N points".
  if s.reward_points > 0 and st.points_enabled then
    insert into public.points_ledger (kind, person_id, amount, source, source_id)
    values ('reward', p_person, s.reward_points, 'survey', o.id);
    reward := s.reward_points;
  end if;
  return jsonb_build_object('submitted', true, 'rewardPoints', reward);
end;
$$;

revoke execute on function public.kudos_submit_survey_response(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.kudos_submit_survey_response(uuid, uuid, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Results (admins only): aggregates, and for an anonymous round only once it's closed with
--    enough responses
-- ---------------------------------------------------------------------------

-- {locked, reason ('open' | 'few'), anonymity, responses, minResponses, closed, questions: [{id,
-- position, type, prompt, category, options, answered, distribution (enps 0-10 / scale 1-5 counts),
-- counts (per option, single / multi), texts (random order, no ids)}], people (attributed only:
-- [{personId, submittedAt, answers: {questionId: value}}])}. A locked anonymous round says only
-- why, the threshold and how many answered (participation, which admins see anyway).
create or replace function public.kudos_survey_results(p_round uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  st public.settings;
  o public.kudos_survey_rounds;
  s public.kudos_surveys;
  n integer;
  closed boolean;
  questions jsonb;
  people jsonb := null;
begin
  if not (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role') and not public.is_admin() then
    raise exception 'Only Kudos admins can see survey results' using errcode = '42501';
  end if;
  select * into o from public.kudos_survey_rounds where id = p_round;
  if not found then
    raise exception 'That survey round doesn''t exist';
  end if;
  select * into s from public.kudos_surveys where id = o.survey_id;
  select * into st from public.settings where id;
  select count(*)::integer into n from public.kudos_survey_responses r where r.round_id = o.id;
  -- Closed means closed_at is set (Close now, or the daily run once its time is up). That close
  -- waits for answers being saved (they hold the round `for share`), so nothing lands after it.
  -- The clock alone never unlocks anything: an answer that started before closes_at can still
  -- be committing.
  closed := o.closed_at is not null;

  if s.anonymity = 'anonymous' and (not closed or n < st.survey_min_responses) then
    return jsonb_build_object(
      'locked', true,
      'reason', case when not closed then 'open' else 'few' end,
      'anonymity', s.anonymity,
      'responses', n,
      'minResponses', st.survey_min_responses,
      'closed', closed
    );
  end if;

  select coalesce(jsonb_agg(x.q order by x.position), '[]'::jsonb) into questions
  from (
    select q.position, jsonb_build_object(
      'id', q.id,
      'position', q.position,
      'type', q.type,
      'prompt', q.prompt,
      'category', q.category,
      'options', q.options,
      'answered', (select count(*) from public.kudos_survey_answers a join public.kudos_survey_responses r on r.id = a.response_id
                    where r.round_id = o.id and a.question_id = q.id),
      'distribution', case when q.type in ('enps', 'scale') then (
          select jsonb_agg((
            select count(*) from public.kudos_survey_answers a join public.kudos_survey_responses r on r.id = a.response_id
            where r.round_id = o.id and a.question_id = q.id and a.number = g.v
          ) order by g.v)
          from generate_series(case when q.type = 'enps' then 0 else 1 end, case when q.type = 'enps' then 10 else 5 end) as g(v)
        ) end,
      'counts', case when q.type in ('single', 'multi') then (
          select jsonb_agg((
            select count(*) from public.kudos_survey_answers a join public.kudos_survey_responses r on r.id = a.response_id
            where r.round_id = o.id and a.question_id = q.id and x.c = any (a.choices)
          ) order by x.ord)
          from jsonb_array_elements_text(q.options) with ordinality as x(c, ord)
        ) end,
      'texts', case when q.type = 'text' then (
          select coalesce(jsonb_agg(a.text order by random()), '[]'::jsonb)
          from public.kudos_survey_answers a join public.kudos_survey_responses r on r.id = a.response_id
          where r.round_id = o.id and a.question_id = q.id
        ) end
    ) as q
    from public.kudos_survey_questions q
    where q.survey_id = s.id
  ) x;

  if s.anonymity = 'attributed' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'personId', r.person_id,
      'submittedAt', r.submitted_at,
      'answers', (
        select coalesce(jsonb_object_agg(a.question_id::text,
          case when a.number is not null then to_jsonb(a.number)
               when a.choices is not null then to_jsonb(a.choices)
               else to_jsonb(a.text) end), '{}'::jsonb)
        from public.kudos_survey_answers a where a.response_id = r.id
      )
    ) order by r.submitted_at, r.person_id), '[]'::jsonb) into people
    from public.kudos_survey_responses r
    where r.round_id = o.id;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'locked', false,
    'anonymity', s.anonymity,
    'responses', n,
    'minResponses', st.survey_min_responses,
    'closed', closed,
    'questions', questions,
    'people', people
  ));
end;
$$;

revoke execute on function public.kudos_survey_results(uuid) from public, anon;
grant execute on function public.kudos_survey_results(uuid) to authenticated, service_role;
