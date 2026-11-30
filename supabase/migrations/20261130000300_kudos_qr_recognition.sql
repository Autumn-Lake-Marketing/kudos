-- Kudos QR code recognition. Repo file only: the PM applies it at ship time, after
-- 20261130000200_kudos_awards_challenges.sql (see the README). Additive: new kudos_* tables,
-- functions, policies and one private Storage bucket, five settings columns (the brand and the QR
-- cron's run marker), and 'qr' added to kudos.source (the check is replaced by name).
--
--   1. Branding (settings.brand_name, brand_logo_path, brand_primary, brand_accent): one brand kit,
--      set by admins in Admin > Settings > Branding. The logo lives in the private kudos-branding
--      bucket (1 MB; png, jpeg, webp; no SVG); the public page gets a short-lived signed URL made by
--      the server after the QR token resolves.
--   2. kudos_qr_codes (+ kudos_qr_code_groups, kudos_qr_code_people): admin-made QR codes. The
--      token (32 random bytes, base64url, made by the server) is only ever shown in the URL;
--      rotating it kills the old URL. Mode internal (teammates, signed in) or external (visitors,
--      always moderated); recipients: everyone, some groups or some people.
--   3. kudos_external_recognitions (+ kudos_external_recipients): what waits for or went through
--      moderation: every visitor note, and teammates' notes from a moderated internal code (those
--      become a kudos, source 'qr', when approved). The visitor's email is never shown to members
--      or in Slack; the client is an HMAC of their IP (never the IP).
--   4. kudos_qr_rate_events: the rate limits' counters (service role only), pruned by the daily
--      QR run after 2 days.
--   5. kudos_qr_admin_messages: the moderators' Slack DMs about each one (service role only),
--      redrawn after a decision.
--   6. Functions: kudos_save_qr_code() / kudos_rotate_qr_code() / kudos_set_qr_code_active()
--      (admins), kudos_qr_take() (rate limits), kudos_qr_submit() (the public form, service role,
--      after the token resolved), kudos_qr_moderate() (row lock; a second click gets acted =
--      false), kudos_visitor_recognitions() (approved visitor notes for members: names, org and
--      message only), kudos_qr_prune_rate_events().
--
-- No anon grant on anything here. The public /q/<token> routes read through the service role on
-- the server, and only after the token resolved to an active code.

-- ---------------------------------------------------------------------------
-- 0. Helpers
-- ---------------------------------------------------------------------------

-- Text from the QR form, made safe for Slack mrkdwn: &, < and > escaped (no <!channel>, <@U…> or
-- <url|label> can be written) and the broadcast words (@here, @channel, @everyone) broken with a
-- zero-width space. Mirrors slackSafe() in src/lib/qr/text.ts (a test keeps them the same).
create or replace function public.kudos_qr_slack_safe(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    replace(replace(replace(coalesce(p_text, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'),
    '([@!])(here|channel|everyone)\M',
    E'\\1\u200B\\2',
    'gi'
  )
$$;

revoke execute on function public.kudos_qr_slack_safe(text) from public, anon, authenticated;
grant execute on function public.kudos_qr_slack_safe(text) to service_role;

-- How many links a text holds (http://, https:// or www.). Mirrors linkCount() in src/lib/qr/text.ts.
create or replace function public.kudos_qr_link_count(p_text text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select count(*)::integer from regexp_matches(coalesce(p_text, ''), '(https?://|www\.)', 'gi')
$$;

revoke execute on function public.kudos_qr_link_count(text) from public, anon, authenticated;
grant execute on function public.kudos_qr_link_count(text) to service_role;

-- ---------------------------------------------------------------------------
-- 1. Settings: the brand kit and the QR run's marker
-- ---------------------------------------------------------------------------

alter table public.settings
  add column if not exists brand_name text check (brand_name is null or char_length(brand_name) between 1 and 60),
  add column if not exists brand_logo_path text check (brand_logo_path is null or brand_logo_path ~ '^logo/[0-9a-f-]{36}\.(png|jpg|webp)$'),
  add column if not exists brand_primary text check (brand_primary is null or brand_primary ~ '^#[0-9a-f]{6}$'),
  add column if not exists brand_accent text check (brand_accent is null or brand_accent ~ '^#[0-9a-f]{6}$'),
  add column if not exists last_qr_date date;

-- ---------------------------------------------------------------------------
-- 2. Kudos from a QR code: source 'qr' (replaces the check by its name)
-- ---------------------------------------------------------------------------

alter table public.kudos drop constraint if exists kudos_source_check;
alter table public.kudos add constraint kudos_source_check check (source in ('slash_command', 'modal', 'message_shortcut', 'qr'));

-- ---------------------------------------------------------------------------
-- 3. QR codes and who they may recognize
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_qr_codes (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 60),
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{43,128}$'),
  mode text not null check (mode in ('internal', 'external')),
  moderated boolean not null default true,
  scope text not null default 'everyone' check (scope in ('everyone', 'groups', 'people')),
  headline text check (headline is null or char_length(headline) <= 200),
  prompt text check (prompt is null or char_length(prompt) <= 200),
  active boolean not null default true,
  created_by text check (created_by is null or char_length(created_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  rotated_at timestamptz,
  -- Visitors' notes always go to a moderator first.
  constraint kudos_qr_codes_external_moderated check (mode = 'internal' or moderated)
);

create index if not exists kudos_qr_codes_created_idx on public.kudos_qr_codes (created_at);

create table if not exists public.kudos_qr_code_groups (
  qr_code_id uuid not null references public.kudos_qr_codes (id) on delete cascade,
  group_id uuid not null references public.kudos_groups (id) on delete cascade,
  primary key (qr_code_id, group_id)
);
create index if not exists kudos_qr_code_groups_group_idx on public.kudos_qr_code_groups (group_id);

create table if not exists public.kudos_qr_code_people (
  qr_code_id uuid not null references public.kudos_qr_codes (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  primary key (qr_code_id, person_id)
);
create index if not exists kudos_qr_code_people_person_idx on public.kudos_qr_code_people (person_id);

-- Only counted teammates are picked for a code (the awards build's guard).
drop trigger if exists kudos_qr_code_people_guard on public.kudos_qr_code_people;
create trigger kudos_qr_code_people_guard before insert or update on public.kudos_qr_code_people
  for each row execute function public.kudos_counted_person_guard();

-- A counted teammate this code may recognize: everyone, one of its groups, or one of its people.
create or replace function public.kudos_qr_in_scope(p_code uuid, p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.kudos_is_counted(p_person) and exists (
    select 1 from public.kudos_qr_codes c
    where c.id = p_code
      and (
        c.scope = 'everyone'
        or (c.scope = 'people' and exists (select 1 from public.kudos_qr_code_people x where x.qr_code_id = c.id and x.person_id = p_person))
        or (c.scope = 'groups' and exists (
          select 1 from public.kudos_qr_code_groups g
          join public.kudos_group_members m on m.group_id = g.group_id
          where g.qr_code_id = c.id and m.person_id = p_person
        ))
      )
  )
$$;

revoke execute on function public.kudos_qr_in_scope(uuid, uuid) from public, anon, authenticated;
grant execute on function public.kudos_qr_in_scope(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. What went to moderation (visitors; teammates on a moderated internal code)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_external_recognitions (
  id uuid primary key default gen_random_uuid(),
  qr_code_id uuid not null references public.kudos_qr_codes (id),
  -- The code's mode when it was sent: external (a visitor) or internal (giver_id, a teammate).
  mode text not null check (mode in ('internal', 'external')),
  giver_id uuid references public.people (id),
  submitter_name text not null check (char_length(submitter_name) between 1 and 80),
  submitter_org text check (submitter_org is null or char_length(submitter_org) between 1 and 80),
  -- Optional, for admins only: never shown to members or in Slack.
  submitter_email text check (submitter_email is null or (char_length(submitter_email) <= 254 and submitter_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$')),
  message text not null check (char_length(message) between 1 and 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'spam')),
  moderated_by text check (moderated_by is null or char_length(moderated_by) <= 320),
  moderated_by_person_id uuid references public.people (id) on delete set null,
  moderated_at timestamptz,
  note text check (note is null or char_length(note) <= 500),
  -- An approved internal one: the kudos it became.
  kudos_id uuid references public.kudos (id) on delete set null,
  slack_channel_id text check (slack_channel_id is null or slack_channel_id ~ '^[A-Z][A-Z0-9]{2,40}$'),
  slack_message_ts text check (slack_message_ts is null or slack_message_ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  -- HMAC of the client's IP with KUDOS_QR_HASH_KEY (never the IP itself).
  client_hash text not null check (client_hash ~ '^[A-Za-z0-9_-]{16,128}$'),
  -- The form's one-time key: sending the same form again returns this row.
  request_key text not null unique check (request_key ~ '^[A-Za-z0-9_-]{16,100}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kudos_external_recognitions_giver check ((mode = 'internal') = (giver_id is not null)),
  constraint kudos_external_recognitions_decided check ((status = 'pending') = (moderated_at is null))
);

create index if not exists kudos_external_recognitions_status_idx on public.kudos_external_recognitions (status, created_at);
create index if not exists kudos_external_recognitions_shared_idx on public.kudos_external_recognitions (moderated_at) where status = 'approved';
create index if not exists kudos_external_recognitions_client_idx on public.kudos_external_recognitions (qr_code_id, client_hash, moderated_at) where status = 'spam';

create table if not exists public.kudos_external_recipients (
  recognition_id uuid not null references public.kudos_external_recognitions (id) on delete cascade,
  person_id uuid not null references public.people (id),
  primary key (recognition_id, person_id)
);
create index if not exists kudos_external_recipients_person_idx on public.kudos_external_recipients (person_id);

-- What was sent never changes, and it's decided once (pending → approved, rejected or spam).
-- After that only the channel post is added (once), the moderator's person row may go, and the
-- kudos it became may be deleted.
create or replace function public.kudos_external_recognitions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id or new.qr_code_id <> old.qr_code_id or new.mode <> old.mode
     or new.giver_id is distinct from old.giver_id or new.submitter_name <> old.submitter_name
     or new.submitter_org is distinct from old.submitter_org or new.submitter_email is distinct from old.submitter_email
     or new.message <> old.message or new.client_hash <> old.client_hash or new.request_key <> old.request_key
     or new.created_at <> old.created_at then
    raise exception 'What was sent can''t be changed';
  end if;
  if old.status <> 'pending' then
    if new.status <> old.status or new.moderated_by is distinct from old.moderated_by
       or new.moderated_at is distinct from old.moderated_at or new.note is distinct from old.note
       or (new.moderated_by_person_id is distinct from old.moderated_by_person_id and new.moderated_by_person_id is not null)
       or (new.kudos_id is distinct from old.kudos_id and new.kudos_id is not null)
       or (old.slack_message_ts is not null and (new.slack_message_ts is distinct from old.slack_message_ts or new.slack_channel_id is distinct from old.slack_channel_id))
       or (new.slack_message_ts is not null and new.status <> 'approved') then
      raise exception 'This was already moderated';
    end if;
  elsif new.slack_message_ts is not null and new.status <> 'approved' then
    raise exception 'Only approved notes are posted';
  end if;
  return new;
end;
$$;

revoke execute on function public.kudos_external_recognitions_guard() from public, anon, authenticated;

drop trigger if exists kudos_external_recognitions_guard on public.kudos_external_recognitions;
create trigger kudos_external_recognitions_guard before update on public.kudos_external_recognitions
  for each row execute function public.kudos_external_recognitions_guard();

-- ---------------------------------------------------------------------------
-- 5. Rate limit counters and the moderators' DMs (service role only)
-- ---------------------------------------------------------------------------

create table if not exists public.kudos_qr_rate_events (
  id bigint generated always as identity primary key,
  bucket text not null check (char_length(bucket) between 1 and 200),
  kind text not null check (kind in ('lookup', 'submit')),
  at timestamptz not null default now()
);
create index if not exists kudos_qr_rate_events_bucket_idx on public.kudos_qr_rate_events (bucket, kind, at);
create index if not exists kudos_qr_rate_events_at_idx on public.kudos_qr_rate_events (at);

create table if not exists public.kudos_qr_admin_messages (
  id uuid primary key default gen_random_uuid(),
  recognition_id uuid not null references public.kudos_external_recognitions (id) on delete cascade,
  channel text not null check (channel ~ '^[A-Z][A-Z0-9]{2,40}$'),
  ts text not null check (ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  created_at timestamptz not null default now(),
  unique (recognition_id, channel)
);

-- ---------------------------------------------------------------------------
-- 6. Row level security: no anon at all; admins read codes and the moderation queue; members read
--    approved visitor notes only through kudos_visitor_recognitions() (no email, no client hash).
-- ---------------------------------------------------------------------------

alter table public.kudos_qr_codes enable row level security;
alter table public.kudos_qr_code_groups enable row level security;
alter table public.kudos_qr_code_people enable row level security;
alter table public.kudos_external_recognitions enable row level security;
alter table public.kudos_external_recipients enable row level security;
alter table public.kudos_qr_rate_events enable row level security;
alter table public.kudos_qr_admin_messages enable row level security;

revoke all on table public.kudos_qr_codes from anon;
revoke all on table public.kudos_qr_code_groups from anon;
revoke all on table public.kudos_qr_code_people from anon;
revoke all on table public.kudos_external_recognitions from anon;
revoke all on table public.kudos_external_recipients from anon;
revoke all on table public.kudos_qr_rate_events from anon;
revoke all on table public.kudos_qr_admin_messages from anon;
revoke all on sequence public.kudos_qr_rate_events_id_seq from anon, authenticated;

revoke insert, update, delete, truncate on table public.kudos_qr_codes from authenticated;
revoke insert, update, delete, truncate on table public.kudos_qr_code_groups from authenticated;
revoke insert, update, delete, truncate on table public.kudos_qr_code_people from authenticated;
revoke insert, update, delete, truncate on table public.kudos_external_recognitions from authenticated;
revoke insert, update, delete, truncate on table public.kudos_external_recipients from authenticated;
revoke all on table public.kudos_qr_rate_events from authenticated;
revoke all on table public.kudos_qr_admin_messages from authenticated;

drop policy if exists kudos_qr_codes_select on public.kudos_qr_codes;
create policy kudos_qr_codes_select on public.kudos_qr_codes
  for select to authenticated using (public.is_admin());

drop policy if exists kudos_qr_code_groups_select on public.kudos_qr_code_groups;
create policy kudos_qr_code_groups_select on public.kudos_qr_code_groups
  for select to authenticated using (public.is_admin());

drop policy if exists kudos_qr_code_people_select on public.kudos_qr_code_people;
create policy kudos_qr_code_people_select on public.kudos_qr_code_people
  for select to authenticated using (public.is_admin());

drop policy if exists kudos_external_recognitions_select on public.kudos_external_recognitions;
create policy kudos_external_recognitions_select on public.kudos_external_recognitions
  for select to authenticated using (public.is_admin());

drop policy if exists kudos_external_recipients_select on public.kudos_external_recipients;
create policy kudos_external_recipients_select on public.kudos_external_recipients
  for select to authenticated using (public.is_admin());

-- Service role only: RLS on, and the only policy matches no row.
drop policy if exists kudos_qr_rate_events_no_access on public.kudos_qr_rate_events;
create policy kudos_qr_rate_events_no_access on public.kudos_qr_rate_events
  for select to authenticated using (false);

drop policy if exists kudos_qr_admin_messages_no_access on public.kudos_qr_admin_messages;
create policy kudos_qr_admin_messages_no_access on public.kudos_qr_admin_messages
  for select to authenticated using (false);

-- ---------------------------------------------------------------------------
-- 7. QR codes (admins, through their own session; or the service role after assertAdmin())
-- ---------------------------------------------------------------------------

-- p: {label, mode, moderated, scope, headline, prompt, active, groupIds?, personIds?, token (new
-- codes only: 32 random bytes made by the server), actor?}. Returns the id.
create or replace function public.kudos_save_qr_code(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  v_label text := btrim(coalesce(p ->> 'label', ''));
  v_mode text := coalesce(p ->> 'mode', '');
  v_scope text := coalesce(p ->> 'scope', 'everyone');
  v_moderated boolean := coalesce((p ->> 'moderated')::boolean, true);
  v_headline text := nullif(btrim(coalesce(p ->> 'headline', '')), '');
  v_prompt text := nullif(btrim(coalesce(p ->> 'prompt', '')), '');
  v_active boolean := coalesce((p ->> 'active')::boolean, true);
  v_groups uuid[];
  v_people uuid[];
  v_id uuid;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change QR codes' using errcode = '42501';
  end if;
  if char_length(v_label) not between 1 and 60 then
    raise exception 'Give the code a name (up to 60 characters)';
  end if;
  if v_mode not in ('internal', 'external') then
    raise exception 'Pick who uses the code: teammates or visitors';
  end if;
  if v_scope not in ('everyone', 'groups', 'people') then
    raise exception 'Pick who can be recognized';
  end if;
  if char_length(coalesce(v_headline, '')) > 200 or char_length(coalesce(v_prompt, '')) > 200 then
    raise exception 'Keep the headline and the prompt to 200 characters each';
  end if;
  -- Visitors' notes always go to a moderator first.
  if v_mode = 'external' then
    v_moderated := true;
  end if;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_groups from jsonb_array_elements_text(coalesce(p -> 'groupIds', '[]'::jsonb)) x;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_people from jsonb_array_elements_text(coalesce(p -> 'personIds', '[]'::jsonb)) x;
  if v_scope = 'groups' and cardinality(v_groups) = 0 then
    raise exception 'Pick at least one group';
  end if;
  if v_scope = 'people' and cardinality(v_people) = 0 then
    raise exception 'Pick at least one person';
  end if;
  if exists (select 1 from unnest(v_groups) g where not exists (select 1 from public.kudos_groups k where k.id = g)) then
    raise exception 'One of those groups doesn''t exist anymore';
  end if;
  if exists (select 1 from unnest(v_people) x where not public.kudos_is_counted(x)) then
    raise exception 'Only current teammates can be picked';
  end if;
  if p_id is null then
    if coalesce(p ->> 'token', '') !~ '^[A-Za-z0-9_-]{43,128}$' then
      raise exception 'This form is out of date. Reload the page and try again';
    end if;
    insert into public.kudos_qr_codes (label, token, mode, moderated, scope, headline, prompt, active, created_by)
    values (v_label, p ->> 'token', v_mode, v_moderated, v_scope, v_headline, v_prompt, v_active, left(nullif(p ->> 'actor', ''), 320))
    returning id into v_id;
  else
    update public.kudos_qr_codes
       set label = v_label, mode = v_mode, moderated = v_moderated, scope = v_scope, headline = v_headline,
           prompt = v_prompt, active = v_active, updated_at = now()
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'That QR code doesn''t exist anymore';
    end if;
  end if;
  delete from public.kudos_qr_code_groups where qr_code_id = v_id;
  delete from public.kudos_qr_code_people where qr_code_id = v_id;
  if v_scope = 'groups' then
    insert into public.kudos_qr_code_groups (qr_code_id, group_id) select v_id, g from unnest(v_groups) g;
  elsif v_scope = 'people' then
    insert into public.kudos_qr_code_people (qr_code_id, person_id) select v_id, x from unnest(v_people) x;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.kudos_save_qr_code(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_qr_code(uuid, jsonb) to authenticated, service_role;

-- A new token (made by the server): the old URL stops working at once. Admins.
create or replace function public.kudos_rotate_qr_code(p_id uuid, p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change QR codes' using errcode = '42501';
  end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{43,128}$' then
    raise exception 'This form is out of date. Reload the page and try again';
  end if;
  update public.kudos_qr_codes set token = p_token, rotated_at = now(), updated_at = now() where id = p_id;
  if not found then
    raise exception 'That QR code doesn''t exist anymore';
  end if;
  return true;
end;
$$;

revoke execute on function public.kudos_rotate_qr_code(uuid, text) from public, anon;
grant execute on function public.kudos_rotate_qr_code(uuid, text) to authenticated, service_role;

-- Turn a code off (its URL shows the generic "isn't active" page) or on again. Admins.
create or replace function public.kudos_set_qr_code_active(p_id uuid, p_active boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  v_changed boolean;
begin
  if not trusted and not public.is_admin() then
    raise exception 'Only Kudos admins can change QR codes' using errcode = '42501';
  end if;
  update public.kudos_qr_codes set active = coalesce(p_active, false), updated_at = now()
   where id = p_id and active is distinct from coalesce(p_active, false);
  v_changed := found;
  if not v_changed and not exists (select 1 from public.kudos_qr_codes where id = p_id) then
    raise exception 'That QR code doesn''t exist anymore';
  end if;
  return v_changed;
end;
$$;

revoke execute on function public.kudos_set_qr_code_active(uuid, boolean) from public, anon;
grant execute on function public.kudos_set_qr_code_active(uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Rate limits (service role, before any other work on a public request)
-- ---------------------------------------------------------------------------

-- p_rules: [{bucket, limit, seconds}]. Every bucket is locked (in a fixed order, so two requests
-- never wait on each other the wrong way round) and counted; if one is at its limit nothing is
-- written and its name comes back. Otherwise one event per bucket is written and null comes back.
create or replace function public.kudos_qr_take(p_kind text, p_rules jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  used integer;
begin
  if p_kind is null or p_kind not in ('lookup', 'submit') then
    raise exception 'Unknown rate limit kind';
  end if;
  if jsonb_typeof(p_rules) <> 'array' or jsonb_array_length(p_rules) not between 1 and 10 then
    raise exception 'Rate limit rules: 1 to 10';
  end if;
  for r in
    select x ->> 'bucket' as bucket from jsonb_array_elements(p_rules) x order by x ->> 'bucket'
  loop
    perform pg_advisory_xact_lock(hashtextextended('kudos-qr-rate:' || p_kind || ':' || r.bucket, 0));
  end loop;
  for r in
    select x ->> 'bucket' as bucket, (x ->> 'limit')::integer as lim, (x ->> 'seconds')::integer as secs
    from jsonb_array_elements(p_rules) x
  loop
    if r.bucket is null or char_length(r.bucket) not between 1 and 200 or r.lim is null or r.lim < 1 or r.secs is null or r.secs < 1 then
      raise exception 'Rate limit rules need a bucket, a limit and seconds';
    end if;
    select count(*) into used from public.kudos_qr_rate_events e
     where e.bucket = r.bucket and e.kind = p_kind and e.at > now() - make_interval(secs => r.secs);
    if used >= r.lim then
      return r.bucket;
    end if;
  end loop;
  insert into public.kudos_qr_rate_events (bucket, kind)
  select x ->> 'bucket', p_kind from jsonb_array_elements(p_rules) x;
  return null;
end;
$$;

revoke execute on function public.kudos_qr_take(text, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_qr_take(text, jsonb) to service_role;

-- The daily run: drops counters older than p_keep (2 days by default). Returns how many.
create or replace function public.kudos_qr_prune_rate_events(p_keep interval default interval '2 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if p_keep is null or p_keep < interval '1 day' then
    raise exception 'Keep at least a day of rate events';
  end if;
  delete from public.kudos_qr_rate_events where at < now() - p_keep;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function public.kudos_qr_prune_rate_events(interval) from public, anon, authenticated;
grant execute on function public.kudos_qr_prune_rate_events(interval) to service_role;

-- ---------------------------------------------------------------------------
-- 9. The public form (service role only, after the token resolved to an active code)
-- ---------------------------------------------------------------------------

-- p: {key, mode (what the form was made for), giverId (internal: from the sign-in), recipientIds,
-- message, name, org, email (external), clientHash, timezone}. The code is locked `for share` (a
-- rotate, edit or switch-off waits for this). A repeat of the same key returns what the first made.
-- Returns {kind: 'kudos', created, kudos} for an unmoderated internal code (saved through
-- create_kudos_once(), source 'qr', never points), else {kind: 'recognition', created, recognition}
-- (pending moderation).
create or replace function public.kudos_qr_submit(p_code uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.kudos_qr_codes;
  x public.kudos_external_recognitions;
  k public.kudos;
  made jsonb;
  v_key text := coalesce(p ->> 'key', '');
  v_hash text := coalesce(p ->> 'clientHash', '');
  v_message text := btrim(coalesce(p ->> 'message', ''));
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_org text := nullif(btrim(coalesce(p ->> 'org', '')), '');
  v_email text := nullif(lower(btrim(coalesce(p ->> 'email', ''))), '');
  v_giver uuid := nullif(p ->> 'giverId', '')::uuid;
  v_recipients uuid[];
  giver public.people;
begin
  if v_key !~ '^[A-Za-z0-9_-]{16,100}$' or v_hash !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception 'This form is out of date. Reload the page and try again';
  end if;
  -- One form at a time: the same form sent twice at once waits here, then finds the first one's note.
  perform pg_advisory_xact_lock(hashtextextended('kudos-qr-form:' || v_key, 0));
  -- The same form again: what the first one made, before any other check.
  select * into x from public.kudos_external_recognitions where request_key = v_key;
  if found then
    if x.qr_code_id <> p_code or x.giver_id is distinct from v_giver then
      raise exception 'This form is out of date. Reload the page and try again';
    end if;
    return jsonb_build_object('kind', 'recognition', 'created', false, 'recognition', to_jsonb(x));
  end if;
  if v_giver is not null then
    select * into k from public.kudos where slack_request_key = 'qr:' || v_key;
    if found then
      if k.giver_id <> v_giver then
        raise exception 'This form is out of date. Reload the page and try again';
      end if;
      return jsonb_build_object('kind', 'kudos', 'created', false, 'kudos', to_jsonb(k));
    end if;
  end if;

  select * into c from public.kudos_qr_codes where id = p_code for share;
  if not found or not c.active then
    raise exception 'This code isn''t active';
  end if;
  if c.mode <> coalesce(p ->> 'mode', '') then
    raise exception 'This form is out of date. Reload the page and try again';
  end if;
  -- Marked as spam on this code in the last 24 hours: nothing more from this client here.
  if exists (
    select 1 from public.kudos_external_recognitions s
    where s.qr_code_id = c.id and s.client_hash = v_hash and s.status = 'spam' and s.moderated_at > now() - interval '24 hours'
  ) then
    raise exception 'We couldn''t send that right now. Please try again later';
  end if;

  select coalesce(array_agg(distinct r::uuid), '{}') into v_recipients from jsonb_array_elements_text(coalesce(p -> 'recipientIds', '[]'::jsonb)) r;
  if cardinality(v_recipients) = 0 then
    raise exception 'Pick who you''re recognizing';
  end if;
  if cardinality(v_recipients) > 5 then
    raise exception 'You can recognize up to 5 people at once';
  end if;
  if exists (select 1 from unnest(v_recipients) r where not public.kudos_qr_in_scope(c.id, r)) then
    raise exception 'Pick people from the list';
  end if;
  if char_length(v_message) not between 1 and 1000 then
    raise exception 'Write a message (up to 1,000 characters)';
  end if;
  if v_message ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' or v_name ~ '[\x01-\x1F\x7F]' or coalesce(v_org, '') ~ '[\x01-\x1F\x7F]' then
    raise exception 'Remove the special characters and try again';
  end if;
  if public.kudos_qr_link_count(v_message) > 2 then
    raise exception 'Keep it to 2 links or fewer';
  end if;

  if c.mode = 'internal' then
    if v_giver is null then
      raise exception 'Please sign in to recognize a teammate';
    end if;
    select * into giver from public.people where id = v_giver for no key update;
    if not found or not giver.is_active or giver.is_guest or giver.is_bot then
      raise exception 'Only teammates can recognize teammates here';
    end if;
    if v_giver = any (v_recipients) then
      raise exception 'You can''t recognize yourself. Pick a teammate instead';
    end if;
    -- Stored Slack-safe in kudos.message (at most 3,000 characters); escaping makes it longer.
    if char_length(public.kudos_qr_slack_safe(v_message)) > 3000 then
      raise exception 'That message is too long once it''s formatted for Slack. Please shorten it';
    end if;
    if not c.moderated then
      made := public.create_kudos_once('qr:' || v_key, v_giver, v_recipients, null, null,
        public.kudos_qr_slack_safe(v_message), 'qr', null, coalesce(nullif(p ->> 'timezone', ''), 'Asia/Hebron'));
      return jsonb_build_object('kind', 'kudos', 'created', made -> 'created', 'kudos', made -> 'kudos');
    end if;
    v_name := left(coalesce(nullif(btrim(giver.real_name), ''), giver.display_name), 80);
    v_org := null;
    v_email := null;
  else
    if v_giver is not null then
      raise exception 'This form is out of date. Reload the page and try again';
    end if;
    if char_length(v_name) not between 1 and 80 then
      raise exception 'Add your name (up to 80 characters)';
    end if;
    if char_length(coalesce(v_org, '')) > 80 then
      raise exception 'Keep the organization to 80 characters';
    end if;
    -- Shown in Slack's headline: no links there (the message may have up to 2).
    if public.kudos_qr_link_count(v_name) > 0 then
      raise exception 'Leave links out of your name';
    end if;
    if public.kudos_qr_link_count(coalesce(v_org, '')) > 0 then
      raise exception 'Leave links out of the organization';
    end if;
    if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then
      raise exception 'That email doesn''t look right';
    end if;
  end if;

  insert into public.kudos_external_recognitions (qr_code_id, mode, giver_id, submitter_name, submitter_org, submitter_email, message, client_hash, request_key)
  values (c.id, c.mode, case when c.mode = 'internal' then v_giver end, v_name, v_org, v_email, v_message, v_hash, v_key)
  returning * into x;
  insert into public.kudos_external_recipients (recognition_id, person_id) select x.id, r from unnest(v_recipients) r;
  return jsonb_build_object('kind', 'recognition', 'created', true, 'recognition', to_jsonb(x));
end;
$$;

revoke execute on function public.kudos_qr_submit(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.kudos_qr_submit(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 10. Moderation (service role only, after the app matched the moderator: Slack's signature, sign-in)
-- ---------------------------------------------------------------------------

-- Approve, reject or mark as spam one that's still pending, by a counted Kudos admin (never the
-- teammate who sent it). The row is locked: of two clicks at once one acts and the other gets
-- {acted: false} with the row as it is now (who moderated it). Approving a teammate's note makes it
-- a kudos (source 'qr', no points; create_kudos_once() keyed by the row, so it's made once).
-- Approving a visitor's note posts nothing here: the app posts it once (the channel ts is saved
-- only while none is).
create or replace function public.kudos_qr_moderate(
  p_id uuid,
  p_admin uuid,
  p_decision text,
  p_note text,
  p_actor text default null,
  p_timezone text default 'Asia/Hebron'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.kudos_external_recognitions;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_actor text;
  v_recipients uuid[];
  made jsonb;
  v_kudos uuid;
begin
  if p_decision is null or p_decision not in ('approve', 'reject', 'spam') then
    raise exception 'Unknown decision: approve, reject or spam';
  end if;
  if not public.kudos_is_admin_person(p_admin) then
    raise exception 'Only Kudos admins can moderate QR notes';
  end if;
  if char_length(coalesce(v_note, '')) > 500 then
    raise exception 'Keep the note to 500 characters';
  end if;
  -- One decision each: a second click waits here, then sees the first one's result.
  select * into x from public.kudos_external_recognitions where id = p_id for update;
  if not found then
    raise exception 'That note doesn''t exist';
  end if;
  if x.status <> 'pending' then
    return jsonb_build_object('acted', false, 'recognition', to_jsonb(x));
  end if;
  if x.giver_id = p_admin then
    raise exception 'You can''t moderate your own note. Another admin will';
  end if;
  select coalesce(nullif(btrim(coalesce(p_actor, '')), ''), p.email, p.display_name) into v_actor from public.people p where p.id = p_admin;
  -- Approving shares it with (or as) teammates: refused when one of them has left since it was sent.
  if p_decision = 'approve' and (
    exists (select 1 from public.kudos_external_recipients r where r.recognition_id = x.id and not public.kudos_is_counted(r.person_id))
    or (x.giver_id is not null and not public.kudos_is_counted(x.giver_id))
  ) then
    raise exception 'Someone on this note has left the team, so it can''t be approved. Reject it instead';
  end if;
  if p_decision = 'approve' and x.mode = 'internal' then
    select coalesce(array_agg(r.person_id order by r.person_id), '{}') into v_recipients from public.kudos_external_recipients r where r.recognition_id = x.id;
    made := public.create_kudos_once('qr:' || x.request_key, x.giver_id, v_recipients, null, null,
      public.kudos_qr_slack_safe(x.message), 'qr', null, coalesce(nullif(p_timezone, ''), 'Asia/Hebron'));
    v_kudos := (made -> 'kudos' ->> 'id')::uuid;
  end if;
  update public.kudos_external_recognitions
     set status = case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'spam' end,
         moderated_by = left(v_actor, 320),
         moderated_by_person_id = p_admin,
         moderated_at = now(),
         note = v_note,
         kudos_id = v_kudos,
         updated_at = now()
   where id = x.id
  returning * into x;
  return jsonb_build_object('acted', true, 'recognition', to_jsonb(x), 'kudos', made -> 'kudos');
end;
$$;

revoke execute on function public.kudos_qr_moderate(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_qr_moderate(uuid, uuid, text, text, text, text) to service_role;

-- Remembers the channel post of an approved visitor note, only while none is saved. True when this
-- one was (a second post's ts never replaces the first).
create or replace function public.kudos_qr_set_post(p_id uuid, p_channel text, p_ts text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.kudos_external_recognitions
     set slack_channel_id = p_channel, slack_message_ts = p_ts, updated_at = now()
   where id = p_id and status = 'approved' and mode = 'external' and slack_message_ts is null;
  return found;
end;
$$;

revoke execute on function public.kudos_qr_set_post(uuid, text, text) from public, anon, authenticated;
grant execute on function public.kudos_qr_set_post(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 11. Approved visitor notes for members (names, organization and message only)
-- ---------------------------------------------------------------------------

-- Newest shared first; only someone's own (p_recipient) or everyone's (null). Members and admins
-- (and the service role); anyone else gets nothing. Never the email, the client hash or the code.
create or replace function public.kudos_visitor_recognitions(p_recipient uuid default null, p_limit integer default 20)
returns table (
  id uuid,
  submitter_name text,
  submitter_org text,
  message text,
  recipient_ids uuid[],
  shared_at timestamptz,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select x.id, x.submitter_name, x.submitter_org, x.message,
         (select coalesce(array_agg(r.person_id order by r.person_id), '{}') from public.kudos_external_recipients r where r.recognition_id = x.id),
         x.moderated_at, x.created_at
  from public.kudos_external_recognitions x
  where x.status = 'approved' and x.mode = 'external'
    and (current_setting('role', true) = 'service_role'
         or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
         or public.is_member() or public.is_admin())
    and (p_recipient is null or exists (select 1 from public.kudos_external_recipients r where r.recognition_id = x.id and r.person_id = p_recipient))
  order by x.moderated_at desc, x.id desc
  limit greatest(1, least(coalesce(p_limit, 20), 200))
$$;

revoke execute on function public.kudos_visitor_recognitions(uuid, integer) from public, anon;
grant execute on function public.kudos_visitor_recognitions(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. The brand logo: a private bucket; admins upload and read; the public page gets a signed URL
--     the server makes with the service role after the QR token resolved.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kudos-branding', 'kudos-branding', false, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists kudos_branding_insert on storage.objects;
create policy kudos_branding_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'kudos-branding' and public.is_admin());

drop policy if exists kudos_branding_update on storage.objects;
create policy kudos_branding_update on storage.objects
  for update to authenticated
  using (bucket_id = 'kudos-branding' and public.is_admin())
  with check (bucket_id = 'kudos-branding' and public.is_admin());

drop policy if exists kudos_branding_delete on storage.objects;
create policy kudos_branding_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'kudos-branding' and public.is_admin());

drop policy if exists kudos_branding_select on storage.objects;
create policy kudos_branding_select on storage.objects
  for select to authenticated
  using (bucket_id = 'kudos-branding' and public.is_admin());
