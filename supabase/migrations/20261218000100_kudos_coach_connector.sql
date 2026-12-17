-- Kudos: the Kudos Coach connector (feat/kudos-coach-connector, MRP-19). Repo file only: apply it
-- by hand when Avi says so, BEFORE deploying the code that uses it (see the README). Additive and
-- safe to run more than once: no existing table, row, policy or function changes, and it touches
-- only new Kudos objects (the shared Supabase project has other apps' tables).
--
--   1. kudos_bot_tokens: one row per bot token an admin made (Admin > Settings > Kudos Coach). Only
--      the token's SHA-256 hash is kept (and its first characters, to tell tokens apart); the
--      token itself is shown once and never stored. Scopes: read, draft. Revoking sets revoked_at;
--      a revoked token is never valid again (the guard trigger refuses un-revoking).
--   2. kudos_bot_calls: the call log (every MCP call: which bot, which tool, the outcome, a short
--      summary of the arguments without their text, how long it took). Unauthorized and
--      rate-limited calls are logged too, at most a few a minute (kudos_bot_log_call()).
--   3. kudos_bot_rate_events: the per-token rate limit counters (kudos_bot_take(); like
--      kudos_qr_rate_events). Service role only.
--   4. kudos_special_dates: the Special dates calendar's custom dates (name, month, day, a year
--      when it doesn't repeat, a note) and the built-in dates an admin hid (builtin_key, hidden).
--      Built-in dates themselves are computed in the app, never stored.
--   5. kudos_coach_drafts: what the bot drafted (an announcement, with an optional GIF link on a GIF
--      service's media host, or a giveaway / incentive / spot award proposal). A draft does nothing
--      until an admin approves it on the site: an approved announcement is posted once by the server
--      (kudos_coach_claim_post() / _finish_post(); a post Slack didn't confirm is held until an admin
--      says whether it's in the channel, kudos_coach_resolve_post()); an approved proposal is only
--      marked approved (points and awards stay with their own pages).
--
-- Row level security on every new table; nothing for anon. Admins (is_admin()) read the tokens
-- (never the hash column), the call log, special dates and drafts; members and rewards managers
-- read none of them. Every write goes through the service role after the server's own check
-- (assertAdmin() for admin actions, the bot token for /api/mcp); the functions below are service
-- role only.

-- ---------------------------------------------------------------------------
-- 1. Bot tokens
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_bot_tokens (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  token_prefix text not null check (token_prefix ~ '^kudos_coach_[A-Za-z0-9_-]{4,12}$'),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null check (scopes = '{read}'::text[] or scopes = '{draft}'::text[] or scopes = '{read,draft}'::text[]),
  created_by text not null check (char_length(created_by) between 1 and 320),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by text check (revoked_by is null or char_length(revoked_by) between 1 and 320),
  constraint kudos_bot_tokens_token_hash_key unique (token_hash),
  constraint kudos_bot_tokens_revoked_check check ((revoked_at is null) = (revoked_by is null))
);

comment on table public.kudos_bot_tokens is
  'Kudos Coach bot tokens (Admin > Settings > Kudos Coach). Only the SHA-256 hash of the token is kept; the token is shown once. Admins read every column but the hash; the service role writes.';

-- What an existing token may change: when it was last used, and being revoked (once, for good).
create or replace function public.kudos_bot_tokens_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id or new.name <> old.name or new.token_prefix <> old.token_prefix or new.token_hash <> old.token_hash
     or new.scopes <> old.scopes or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'A bot token can''t be changed; revoke it and make a new one';
  end if;
  if old.revoked_at is not null and (new.revoked_at is distinct from old.revoked_at or new.revoked_by is distinct from old.revoked_by) then
    raise exception 'A revoked bot token stays revoked';
  end if;
  return new;
end;
$$;

revoke execute on function public.kudos_bot_tokens_guard() from public, anon, authenticated;

drop trigger if exists kudos_bot_tokens_guard on public.kudos_bot_tokens;
create trigger kudos_bot_tokens_guard before update on public.kudos_bot_tokens
  for each row execute function public.kudos_bot_tokens_guard();

-- ---------------------------------------------------------------------------
-- 2. The call log
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_bot_calls (
  id bigint generated always as identity primary key,
  token_id uuid references public.kudos_bot_tokens (id),
  tool text not null check (char_length(tool) between 1 and 80),
  outcome text not null check (outcome in ('ok', 'denied', 'rate_limited', 'error', 'unauthorized')),
  summary text not null default '' check (char_length(summary) <= 200),
  duration_ms integer not null default 0 check (duration_ms between 0 and 600000),
  created_at timestamptz not null default now()
);
create index if not exists kudos_bot_calls_token_id_idx on public.kudos_bot_calls (token_id, created_at);
create index if not exists kudos_bot_calls_created_at_idx on public.kudos_bot_calls (created_at);

comment on table public.kudos_bot_calls is
  'Every Kudos Coach (MCP) call: bot, tool, outcome, a short argument summary (never text, never the token), duration. Admins read; the service role writes (kudos_bot_log_call()).';

-- ---------------------------------------------------------------------------
-- 3. Rate limit counters (service role only)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_bot_rate_events (
  id bigint generated always as identity primary key,
  token_id uuid not null references public.kudos_bot_tokens (id),
  at timestamptz not null default now()
);
create index if not exists kudos_bot_rate_events_token_id_idx on public.kudos_bot_rate_events (token_id, at);

comment on table public.kudos_bot_rate_events is
  'Kudos Coach rate limit counters, one row per counted call (kudos_bot_take(); pruned there after 2 days). Service role only.';

-- ---------------------------------------------------------------------------
-- 4. Special dates
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_special_dates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  month smallint check (month between 1 and 12),
  day smallint check (day between 1 and 31),
  year smallint check (year between 2000 and 2100),
  recurring_yearly boolean not null default true,
  note text check (note is null or char_length(note) <= 300),
  builtin_key text check (
    builtin_key is null or builtin_key in (
      'new_years_day', 'valentines_day', 'st_patricks_day', 'memorial_day', 'independence_day', 'labor_day', 'halloween',
      'thanksgiving', 'christmas_eve', 'christmas_day', 'new_years_eve', 'rosh_hashanah', 'yom_kippur', 'hanukkah', 'passover'
    )
  ),
  hidden boolean not null default false,
  created_by text check (created_by is null or char_length(created_by) between 1 and 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kudos_special_dates_builtin_key_key unique (builtin_key),
  -- A custom date: a real month and day (Feb 29 only when it repeats or in a leap year), a year
  -- exactly when it doesn't repeat, never hidden (delete it instead). A built-in's row only says
  -- whether it's hidden: its date is computed each year.
  constraint kudos_special_dates_date_check check (
    (
      builtin_key is null and month is not null and day is not null and not hidden
      and recurring_yearly = (year is null)
      and day <= case
        when month = 2 then case when year is null or ((year % 4 = 0 and year % 100 <> 0) or year % 400 = 0) then 29 else 28 end
        when month in (4, 6, 9, 11) then 30
        else 31
      end
    )
    or (builtin_key is not null and month is null and day is null and year is null and recurring_yearly and note is null)
  )
);

comment on table public.kudos_special_dates is
  'Admin > Recognition > Special dates: custom dates (repeating yearly, or once with a year) and which built-in dates (computed in the app) an admin hid. Admins read; the service role writes after assertAdmin().';

-- ---------------------------------------------------------------------------
-- 5. Coach drafts
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_coach_drafts (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references public.kudos_bot_tokens (id),
  kind text not null check (kind in ('announcement', 'giveaway', 'incentive', 'spot_award')),
  title text check (title is null or char_length(btrim(title)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  -- An announcement's optional GIF: the bot's https link on a GIF service's media host (never
  -- searched or picked by Kudos). The server also checks it answers as image/gif or image/webp.
  gif_url text check (
    gif_url is null or (
      char_length(gif_url) <= 2048
      and gif_url ~ '^https://(media[0-9]*\.giphy\.com|i\.giphy\.com|media[0-9]*\.tenor\.com|static\.klipy\.com)/[^\s]*$'
    )
  ),
  audience_person_ids uuid[] not null default '{}' check (cardinality(audience_person_ids) <= 50),
  audience_group_ids uuid[] not null default '{}' check (cardinality(audience_group_ids) <= 20),
  suggested_points integer check (suggested_points is null or suggested_points between 1 and 100000),
  award_id uuid references public.kudos_awards (id) on delete set null,
  proposed_date date,
  rationale text check (rationale is null or char_length(rationale) <= 1000),
  idempotency_key text check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9_.:-]{8,100}$'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  edited boolean not null default false,
  edited_by text check (edited_by is null or char_length(edited_by) between 1 and 320),
  decided_by text check (decided_by is null or char_length(decided_by) between 1 and 320),
  decided_at timestamptz,
  decline_reason text check (decline_reason is null or char_length(decline_reason) <= 500),
  result_channel text check (result_channel is null or result_channel ~ '^[A-Z][A-Z0-9]{2,40}$'),
  result_ts text check (result_ts is null or result_ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  posting_claimed_at timestamptz,
  posting_claimed_by text check (posting_claimed_by is null or char_length(posting_claimed_by) between 1 and 320),
  -- The one posting attempt that holds the claim (finishing, releasing and the last check before
  -- Slack all need it, so an older attempt can never act on a newer claim).
  posting_attempt uuid,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  -- Slack didn't confirm a post (a timeout, a server error): no new post until an admin checks the
  -- channel and says whether it's there (kudos_coach_resolve_post()).
  post_uncertain boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kudos_coach_drafts_decided_check check ((status = 'pending') = (decided_at is null) and (status = 'pending') = (decided_by is null)),
  constraint kudos_coach_drafts_award_check check (kind = 'spot_award' or award_id is null),
  constraint kudos_coach_drafts_points_check check (kind <> 'announcement' or suggested_points is null),
  -- An approved announcement is one that was posted: its Slack message is saved, or (Slack didn't
  -- confirm) an admin said it's in the channel. Nothing else is ever posted.
  constraint kudos_coach_drafts_posted_check check (
    case when kind = 'announcement' and status = 'approved' then (result_ts is not null and result_channel is not null) or (post_uncertain and result_ts is null and result_channel is null)
         else result_ts is null and result_channel is null end
  ),
  constraint kudos_coach_drafts_gif_check check (kind = 'announcement' or gif_url is null),
  constraint kudos_coach_drafts_uncertain_check check (not post_uncertain or (kind = 'announcement' and posting_claimed_at is null)),
  constraint kudos_coach_drafts_decline_check check (status = 'declined' or decline_reason is null),
  constraint kudos_coach_drafts_claim_check check (
    (posting_claimed_at is null) = (posting_claimed_by is null)
    and (posting_claimed_at is null) = (posting_attempt is null)
    and (posting_claimed_at is null or (status = 'pending' and kind = 'announcement'))
  )
);
create unique index if not exists kudos_coach_drafts_idempotency_idx on public.kudos_coach_drafts (token_id, idempotency_key) where idempotency_key is not null;
create index if not exists kudos_coach_drafts_token_id_idx on public.kudos_coach_drafts (token_id, status);
create index if not exists kudos_coach_drafts_award_id_idx on public.kudos_coach_drafts (award_id);
create index if not exists kudos_coach_drafts_status_idx on public.kudos_coach_drafts (status, created_at);

comment on table public.kudos_coach_drafts is
  'What the Kudos Coach bot drafted (Admin > Recognition > Coach drafts). Nothing happens until an admin approves: an announcement is then posted once; a proposal is only marked approved. Admins read; the service role writes after assertAdmin() or the bot token check.';

-- A decided draft never changes again.
create or replace function public.kudos_coach_drafts_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status <> 'pending' then
    raise exception 'This draft was already decided';
  end if;
  if new.id <> old.id or new.token_id <> old.token_id or new.kind <> old.kind or new.created_at <> old.created_at
     or new.idempotency_key is distinct from old.idempotency_key then
    raise exception 'A draft''s bot, kind and key can''t change';
  end if;
  return new;
end;
$$;

revoke execute on function public.kudos_coach_drafts_guard() from public, anon, authenticated;

drop trigger if exists kudos_coach_drafts_guard on public.kudos_coach_drafts;
create trigger kudos_coach_drafts_guard before update on public.kudos_coach_drafts
  for each row execute function public.kudos_coach_drafts_guard();

-- ---------------------------------------------------------------------------
-- 6. Row level security: admins read; members, rewards managers and anon read nothing. Writes:
--    the service role only (after the server's own check).
-- ---------------------------------------------------------------------------

alter table public.kudos_bot_tokens enable row level security;
alter table public.kudos_bot_calls enable row level security;
alter table public.kudos_bot_rate_events enable row level security;
alter table public.kudos_special_dates enable row level security;
alter table public.kudos_coach_drafts enable row level security;

revoke all on table public.kudos_bot_tokens from public, anon, authenticated;
revoke all on table public.kudos_bot_calls from public, anon, authenticated;
revoke all on table public.kudos_bot_rate_events from public, anon, authenticated;
revoke all on table public.kudos_special_dates from public, anon, authenticated;
revoke all on table public.kudos_coach_drafts from public, anon, authenticated;
revoke all on sequence public.kudos_bot_calls_id_seq from public, anon, authenticated;
revoke all on sequence public.kudos_bot_rate_events_id_seq from public, anon, authenticated;

-- Never the hash: admins read the other columns.
grant select (id, name, token_prefix, scopes, created_by, created_at, last_used_at, revoked_at, revoked_by) on table public.kudos_bot_tokens to authenticated;
grant select on table public.kudos_bot_calls to authenticated;
grant select on table public.kudos_special_dates to authenticated;
grant select on table public.kudos_coach_drafts to authenticated;

grant select, insert, update on table public.kudos_bot_tokens to service_role;
grant select, insert, delete on table public.kudos_bot_calls to service_role;
grant select, insert, delete on table public.kudos_bot_rate_events to service_role;
grant select, insert, update, delete on table public.kudos_special_dates to service_role;
grant select, insert, update on table public.kudos_coach_drafts to service_role;
grant usage, select on sequence public.kudos_bot_calls_id_seq to service_role;
grant usage, select on sequence public.kudos_bot_rate_events_id_seq to service_role;

drop policy if exists kudos_bot_tokens_select_admin on public.kudos_bot_tokens;
create policy kudos_bot_tokens_select_admin on public.kudos_bot_tokens
  for select to authenticated using (public.is_admin());

drop policy if exists kudos_bot_calls_select_admin on public.kudos_bot_calls;
create policy kudos_bot_calls_select_admin on public.kudos_bot_calls
  for select to authenticated using (public.is_admin());

-- Service role only: RLS on, and the only policy matches no row (the service role bypasses RLS).
drop policy if exists kudos_bot_rate_events_no_access on public.kudos_bot_rate_events;
create policy kudos_bot_rate_events_no_access on public.kudos_bot_rate_events
  for select to authenticated using (false);

drop policy if exists kudos_special_dates_select_admin on public.kudos_special_dates;
create policy kudos_special_dates_select_admin on public.kudos_special_dates
  for select to authenticated using (public.is_admin());

drop policy if exists kudos_coach_drafts_select_admin on public.kudos_coach_drafts;
create policy kudos_coach_drafts_select_admin on public.kudos_coach_drafts
  for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 7. Functions for /api/mcp and the Coach admin actions (service role only)
-- ---------------------------------------------------------------------------

-- The token with this SHA-256 hash (hex), or null: its id, name, scopes, hash and whether it's
-- revoked (the route compares the hash again in constant time and refuses a revoked one). A
-- valid token's last_used_at moves on, at most once a minute.
create or replace function public.kudos_bot_auth(p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.kudos_bot_tokens%rowtype;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into t from public.kudos_bot_tokens where token_hash = p_hash;
  if not found then
    return null;
  end if;
  if t.revoked_at is null and (t.last_used_at is null or t.last_used_at < now() - interval '1 minute') then
    update public.kudos_bot_tokens set last_used_at = now() where id = t.id and revoked_at is null;
  end if;
  return jsonb_build_object('id', t.id, 'name', t.name, 'scopes', to_jsonb(t.scopes), 'token_hash', t.token_hash, 'revoked', t.revoked_at is not null);
end;
$$;

revoke execute on function public.kudos_bot_auth(text) from public, anon, authenticated;
grant execute on function public.kudos_bot_auth(text) to service_role;

-- Counts one call for the token: 'minute' or 'day' when that limit is already reached (nothing is
-- counted then), else null. Calls of one token are counted one at a time (an advisory lock), and
-- that token's counters older than 2 days are dropped on the way.
create or replace function public.kudos_bot_take(p_token uuid, p_per_minute integer, p_per_day integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  used integer;
begin
  if p_token is null or p_per_minute is null or p_per_day is null or p_per_minute < 1 or p_per_day < p_per_minute or p_per_day > 100000 then
    raise exception 'Rate limits need a token, a per-minute and a per-day limit';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('kudos-bot-rate:' || p_token::text, 0));
  delete from public.kudos_bot_rate_events where token_id = p_token and at < now() - interval '2 days';
  select count(*) into used from public.kudos_bot_rate_events where token_id = p_token and at > now() - interval '1 minute';
  if used >= p_per_minute then
    return 'minute';
  end if;
  select count(*) into used from public.kudos_bot_rate_events where token_id = p_token and at > now() - interval '1 day';
  if used >= p_per_day then
    return 'day';
  end if;
  insert into public.kudos_bot_rate_events (token_id) values (p_token);
  return null;
end;
$$;

revoke execute on function public.kudos_bot_take(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.kudos_bot_take(uuid, integer, integer) to service_role;

-- Writes one call log row. Refusals that cost a caller nothing (unauthorized, rate limited) are
-- logged at most 20 a minute per token (and 20 a minute for calls with no valid token), so nobody
-- can fill the log; rows older than 90 days are dropped on the way. Returns whether it was written.
create or replace function public.kudos_bot_log_call(p_token uuid, p_tool text, p_outcome text, p_summary text, p_duration_ms integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  recent integer;
begin
  if p_outcome in ('unauthorized', 'rate_limited') then
    perform pg_advisory_xact_lock(hashtextextended('kudos-bot-log:' || coalesce(p_token::text, 'none'), 0));
    select count(*) into recent from public.kudos_bot_calls c
     where c.token_id is not distinct from p_token and c.outcome in ('unauthorized', 'rate_limited') and c.created_at > now() - interval '1 minute';
    if recent >= 20 then
      return false;
    end if;
  end if;
  -- The log keeps 90 days.
  delete from public.kudos_bot_calls where created_at < now() - interval '90 days';
  insert into public.kudos_bot_calls (token_id, tool, outcome, summary, duration_ms)
  values (
    p_token,
    left(coalesce(nullif(btrim(p_tool), ''), 'unknown'), 80),
    p_outcome,
    left(coalesce(p_summary, ''), 200),
    least(greatest(coalesce(p_duration_ms, 0), 0), 600000)
  );
  return true;
end;
$$;

revoke execute on function public.kudos_bot_log_call(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.kudos_bot_log_call(uuid, text, text, text, integer) to service_role;

-- Inserts a draft for a bot (p: kind, title, body, gif_url, audience_person_ids, audience_group_ids,
-- suggested_points, award_id, proposed_date, rationale, idempotency_key). The token must be valid
-- with the draft scope. The same idempotency key again returns the first draft (created false) and
-- its status now. At most 50 pending drafts per bot. Every person must be
-- a counted teammate, every group must exist, and a spot award proposal's award must be active.
-- Nothing else is written: no Slack post, no points, no award.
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
  select count(*) into pending from public.kudos_coach_drafts where token_id = p_token and status = 'pending';
  if pending >= 50 then
    raise exception 'This bot already has 50 drafts waiting for an admin' using errcode = 'P0001';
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
    suggested_points, award_id, proposed_date, rationale, idempotency_key
  ) values (
    p_token, v_kind, nullif(p ->> 'title', ''), p ->> 'body', nullif(p ->> 'gif_url', ''), (select coalesce(array_agg(distinct x), '{}') from unnest(v_people) x),
    (select coalesce(array_agg(distinct x), '{}') from unnest(v_groups) x),
    nullif(p ->> 'suggested_points', '')::integer, v_award, nullif(p ->> 'proposed_date', '')::date, nullif(p ->> 'rationale', ''), v_key
  )
  returning id into v_id;
  return jsonb_build_object('created', true, 'id', v_id, 'status', 'pending');
end;
$$;

revoke execute on function public.kudos_coach_create_draft(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_coach_create_draft(uuid, jsonb) to service_role;

-- An admin's edit of a waiting draft (p: title, body, gif_url (announcements only),
-- audience_person_ids, audience_group_ids, suggested_points (proposals only)). Never while it's
-- being posted or held (a post Slack didn't confirm): false then. A posting claim left past its
-- lease (the server stopped mid-post) is turned into a hold first, so it can't be lost.
-- Returns false when it isn't waiting any more (decided, or being posted).
create or replace function public.kudos_coach_edit_draft(p_id uuid, p jsonb, p_actor text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
  v_people uuid[] := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'audience_person_ids', '[]'::jsonb))::uuid), '{}');
  v_groups uuid[] := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'audience_group_ids', '[]'::jsonb))::uuid), '{}');
begin
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'Who is editing?';
  end if;
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found then
    raise exception 'That draft doesn''t exist' using errcode = 'P0001';
  end if;
  if d.status <> 'pending' or d.post_uncertain or (d.posting_claimed_at is not null and d.posting_claimed_at > now() - interval '5 minutes') then
    return false;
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
    return false;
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
  update public.kudos_coach_drafts set
    title = nullif(p ->> 'title', ''),
    body = p ->> 'body',
    gif_url = case when d.kind = 'announcement' then nullif(p ->> 'gif_url', '') else null end,
    audience_person_ids = (select coalesce(array_agg(distinct x), '{}') from unnest(v_people) x),
    audience_group_ids = (select coalesce(array_agg(distinct x), '{}') from unnest(v_groups) x),
    suggested_points = case when d.kind = 'announcement' then null else nullif(p ->> 'suggested_points', '')::integer end,
    edited = true,
    edited_by = lower(btrim(p_actor)),
    updated_at = now()
  where id = p_id;
  return true;
end;
$$;

revoke execute on function public.kudos_coach_edit_draft(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.kudos_coach_edit_draft(uuid, jsonb, text) to service_role;

-- Decline any waiting draft (with an optional reason), or approve a waiting proposal (a giveaway,
-- incentive or spot award: only marked approved; an announcement is approved by being posted,
-- kudos_coach_claim_post() / kudos_coach_finish_post()). A second click gets acted false and who
-- decided. Never while an announcement is being posted.
create or replace function public.kudos_coach_decide_draft(p_id uuid, p_decision text, p_actor text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  if p_decision is null or p_decision not in ('approve', 'decline') then
    raise exception 'Approve or decline';
  end if;
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'Who is deciding?';
  end if;
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found then
    raise exception 'That draft doesn''t exist' using errcode = 'P0001';
  end if;
  if d.status <> 'pending' then
    return jsonb_build_object('acted', false, 'status', d.status, 'decided_by', d.decided_by);
  end if;
  if d.posting_claimed_at is not null and d.posting_claimed_at > now() - interval '5 minutes' then
    raise exception 'This announcement is being posted right now' using errcode = 'P0001';
  end if;
  if p_decision = 'approve' and d.kind = 'announcement' then
    raise exception 'An announcement is approved by posting it' using errcode = 'P0001';
  end if;
  update public.kudos_coach_drafts set
    status = case when p_decision = 'approve' then 'approved' else 'declined' end,
    decided_by = lower(btrim(p_actor)),
    decided_at = now(),
    decline_reason = case when p_decision = 'decline' then nullif(left(btrim(coalesce(p_reason, '')), 500), '') else null end,
    posting_claimed_at = null,
    posting_claimed_by = null,
    posting_attempt = null,
    updated_at = now()
  where id = p_id;
  return jsonb_build_object('acted', true, 'status', case when p_decision = 'approve' then 'approved' else 'declined' end, 'decided_by', lower(btrim(p_actor)));
end;
$$;

revoke execute on function public.kudos_coach_decide_draft(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_coach_decide_draft(uuid, text, text, text) to service_role;

-- Claims a waiting announcement for posting (a 5-minute lease, so two clicks never post twice):
-- claimed true with this attempt's id, or false with why ('decided' + who, 'busy' + who, or 'uncertain': Slack didn't
-- confirm an earlier post, or a claim was left past its lease because the server stopped mid-post,
-- so it may be in the channel: nothing is posted until an admin resolves it).
create or replace function public.kudos_coach_claim_post(p_id uuid, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
  v_attempt uuid;
begin
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'Who is posting?';
  end if;
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found then
    raise exception 'That draft doesn''t exist' using errcode = 'P0001';
  end if;
  if d.kind <> 'announcement' then
    raise exception 'Only an announcement is posted' using errcode = 'P0001';
  end if;
  if d.status <> 'pending' then
    return jsonb_build_object('claimed', false, 'reason', 'decided', 'status', d.status, 'decided_by', d.decided_by);
  end if;
  if d.posting_claimed_at is not null and d.posting_claimed_at > now() - interval '5 minutes' then
    return jsonb_build_object('claimed', false, 'reason', 'busy', 'status', d.status, 'decided_by', d.posting_claimed_by);
  end if;
  if d.posting_claimed_at is not null then
    -- Left past its lease: the post may have gone out. Held, never claimed again.
    update public.kudos_coach_drafts set
      post_uncertain = true,
      posting_claimed_at = null,
      posting_claimed_by = null,
      posting_attempt = null,
      last_error = 'An earlier post was interrupted. It may be in the kudos channel.',
      updated_at = now()
    where id = p_id;
    return jsonb_build_object('claimed', false, 'reason', 'uncertain', 'status', d.status, 'decided_by', null);
  end if;
  if d.post_uncertain then
    return jsonb_build_object('claimed', false, 'reason', 'uncertain', 'status', d.status, 'decided_by', null);
  end if;
  v_attempt := gen_random_uuid();
  update public.kudos_coach_drafts set posting_claimed_at = now(), posting_claimed_by = lower(btrim(p_actor)), posting_attempt = v_attempt, updated_at = now() where id = p_id;
  return jsonb_build_object('claimed', true, 'reason', null, 'status', 'pending', 'decided_by', null, 'attempt', v_attempt);
end;
$$;

revoke execute on function public.kudos_coach_claim_post(uuid, text) from public, anon, authenticated;
grant execute on function public.kudos_coach_claim_post(uuid, text) to service_role;

-- The last check before Slack: true only while this attempt still holds a live claim (its lease is
-- renewed); false once it ran out or was taken over, so a late attempt never posts.
create or replace function public.kudos_coach_confirm_post(p_id uuid, p_attempt uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found or d.status <> 'pending' or p_attempt is null or d.posting_attempt is distinct from p_attempt
     or d.posting_claimed_at <= now() - interval '5 minutes' then
    return false;
  end if;
  update public.kudos_coach_drafts set posting_claimed_at = now(), updated_at = now() where id = p_id;
  return true;
end;
$$;

revoke execute on function public.kudos_coach_confirm_post(uuid, uuid) from public, anon, authenticated;
grant execute on function public.kudos_coach_confirm_post(uuid, uuid) to service_role;

-- The claimed announcement was posted: approved, with its Slack message. Only by the attempt that
-- holds the claim; false when it doesn't (nothing changes).
create or replace function public.kudos_coach_finish_post(p_id uuid, p_attempt uuid, p_channel text, p_ts text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found or d.status <> 'pending' or p_attempt is null or d.posting_attempt is distinct from p_attempt then
    return false;
  end if;
  update public.kudos_coach_drafts set
    status = 'approved',
    decided_by = d.posting_claimed_by,
    decided_at = now(),
    result_channel = p_channel,
    result_ts = p_ts,
    posting_claimed_at = null,
    posting_claimed_by = null,
    posting_attempt = null,
    last_error = null,
    updated_at = now()
  where id = p_id;
  return true;
end;
$$;

revoke execute on function public.kudos_coach_finish_post(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.kudos_coach_finish_post(uuid, uuid, text, text) to service_role;

-- The post didn't go through as planned: the claim is given back and the draft stays waiting, with
-- the error (a short message, no secrets) for the page. p_uncertain: Slack didn't confirm (it may
-- be in the channel), so no new post until an admin resolves it (kudos_coach_resolve_post()).
create or replace function public.kudos_coach_release_post(p_id uuid, p_attempt uuid, p_error text, p_uncertain boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found or d.status <> 'pending' or p_attempt is null or d.posting_attempt is distinct from p_attempt then
    return false;
  end if;
  update public.kudos_coach_drafts set
    posting_claimed_at = null,
    posting_claimed_by = null,
    posting_attempt = null,
    last_error = nullif(left(btrim(coalesce(p_error, '')), 300), ''),
    post_uncertain = coalesce(p_uncertain, false),
    updated_at = now()
  where id = p_id;
  return true;
end;
$$;

revoke execute on function public.kudos_coach_release_post(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.kudos_coach_release_post(uuid, uuid, text, boolean) to service_role;

-- An admin checked the kudos channel after Slack didn't confirm a post (or a claim was left past its
-- lease): 'posted' (it's there: approved, with no saved message) or 'not_posted' (it isn't: the draft
-- can be approved, and posted, again). False when there's nothing to resolve (a live claim, already
-- resolved or decided).
create or replace function public.kudos_coach_resolve_post(p_id uuid, p_actor text, p_resolution text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kudos_coach_drafts%rowtype;
begin
  if p_resolution is null or p_resolution not in ('posted', 'not_posted') then
    raise exception 'Posted or not posted';
  end if;
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'Who is resolving?';
  end if;
  select * into d from public.kudos_coach_drafts where id = p_id for update;
  if not found or d.status <> 'pending'
     or not (d.post_uncertain or (d.posting_claimed_at is not null and d.posting_claimed_at <= now() - interval '5 minutes')) then
    return false;
  end if;
  if p_resolution = 'posted' then
    update public.kudos_coach_drafts set
      status = 'approved',
      decided_by = lower(btrim(p_actor)),
      decided_at = now(),
      post_uncertain = true,
      posting_claimed_at = null,
      posting_claimed_by = null,
      posting_attempt = null,
      last_error = null,
      updated_at = now()
    where id = p_id;
  else
    update public.kudos_coach_drafts set
      post_uncertain = false,
      posting_claimed_at = null,
      posting_claimed_by = null,
      posting_attempt = null,
      last_error = null,
      updated_at = now()
    where id = p_id;
  end if;
  return true;
end;
$$;

revoke execute on function public.kudos_coach_resolve_post(uuid, text, text) from public, anon, authenticated;
grant execute on function public.kudos_coach_resolve_post(uuid, text, text) to service_role;
