-- Kudos Phase 1 schema.
-- Every table has row level security enabled with explicit policies:
--   * members (signed-in people in the directory, plus admins) can read the feed;
--   * only admins can write values, people, celebrations and settings;
--   * kudos are written by the Slack integration with the service role (which bypasses RLS).

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.people (
  id uuid primary key default gen_random_uuid(),
  slack_user_id text unique,
  email text,
  display_name text not null,
  real_name text,
  avatar_url text,
  title text,
  is_active boolean not null default true,
  is_bot boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index people_email_lower_key on public.people (lower(email)) where email is not null;
create trigger people_set_updated_at before update on public.people
  for each row execute function public.set_updated_at();

-- "values" is an SQL keyword, so the table name is always quoted.
create table public."values" (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  emoji text not null default '',
  description text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index values_name_lower_key on public."values" (lower(name));
create trigger values_set_updated_at before update on public."values"
  for each row execute function public.set_updated_at();

create table public.kudos (
  id uuid primary key default gen_random_uuid(),
  giver_id uuid not null references public.people (id) on delete restrict,
  value_id uuid references public."values" (id) on delete set null,
  message text not null check (char_length(message) between 1 and 3000),
  source text not null check (source in ('slash_command', 'modal', 'message_shortcut')),
  -- Link to the Slack message being recognized (message shortcut only).
  context_permalink text,
  -- Where the kudos card was posted.
  slack_channel_id text,
  slack_message_ts text,
  created_at timestamptz not null default now()
);
create index kudos_created_at_idx on public.kudos (created_at desc);
create index kudos_giver_idx on public.kudos (giver_id);

create table public.kudos_recipients (
  kudos_id uuid not null references public.kudos (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete restrict,
  primary key (kudos_id, person_id)
);
create index kudos_recipients_person_idx on public.kudos_recipients (person_id);

-- Birthdays and work anniversaries. Birth year is optional (we only need month/day);
-- work anniversaries need the start year to count years.
create table public.celebrations (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete cascade,
  kind text not null check (kind in ('birthday', 'work_anniversary')),
  month smallint not null check (month between 1 and 12),
  day smallint not null check (day between 1 and 31),
  year smallint check (year between 1900 and 2100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (person_id, kind),
  check (kind <> 'work_anniversary' or year is not null)
);
create trigger celebrations_set_updated_at before update on public.celebrations
  for each row execute function public.set_updated_at();

-- Single-row settings table.
create table public.settings (
  id boolean primary key default true check (id),
  kudos_channel_id text,
  -- Null means "use the kudos channel".
  celebrations_channel_id text,
  weekly_recap_enabled boolean not null default true,
  celebrations_enabled boolean not null default true,
  -- Idempotency markers so a retried cron never double-posts.
  last_recap_week_start date,
  last_celebrations_date date,
  updated_at timestamptz not null default now()
);
create trigger settings_set_updated_at before update on public.settings
  for each row execute function public.set_updated_at();
insert into public.settings (id) values (true);

-- The owners (super admin permissions), the only list of them: the app reads this table on the
-- server (src/lib/auth/owners.ts) and is_admin() reads it here. It holds no real address in the
-- repo: a fresh database gets three placeholders, and real owners are added by hand in the
-- database only (never through the app or a migration).
create table public.admin_allowlist (
  email text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);
insert into public.admin_allowlist (email) values
  ('owner-1@example.com'),
  ('owner-2@example.com'),
  ('owner-3@example.com');

-- ---------------------------------------------------------------------------
-- Auth helpers used by policies
-- ---------------------------------------------------------------------------

-- Verified email of the signed-in user, read from auth.users (not from editable metadata).
create or replace function public.auth_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(u.email)
  from auth.users u
  where u.id = auth.uid()
    and u.email_confirmed_at is not null
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_allowlist a where a.email = public.auth_email()
  )
$$;

-- A member is an admin or an active person in the directory with the same email.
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
      and p.email is not null
      and lower(p.email) = public.auth_email()
  )
$$;

revoke execute on function public.auth_email() from public, anon;
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.is_member() from public, anon;
grant execute on function public.auth_email() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_member() to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.people enable row level security;
alter table public."values" enable row level security;
alter table public.kudos enable row level security;
alter table public.kudos_recipients enable row level security;
alter table public.celebrations enable row level security;
alter table public.settings enable row level security;
alter table public.admin_allowlist enable row level security;

-- people: members read; admins write.
create policy people_select_members on public.people
  for select to authenticated using (public.is_member());
create policy people_insert_admins on public.people
  for insert to authenticated with check (public.is_admin());
create policy people_update_admins on public.people
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy people_delete_admins on public.people
  for delete to authenticated using (public.is_admin());

-- values: members read; admins write.
create policy values_select_members on public."values"
  for select to authenticated using (public.is_member());
create policy values_insert_admins on public."values"
  for insert to authenticated with check (public.is_admin());
create policy values_update_admins on public."values"
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy values_delete_admins on public."values"
  for delete to authenticated using (public.is_admin());

-- kudos: members read the feed. Kudos are created from Slack with the service role, so there
-- is deliberately no insert policy; admins may edit or remove a kudos for moderation.
create policy kudos_select_members on public.kudos
  for select to authenticated using (public.is_member());
create policy kudos_update_admins on public.kudos
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy kudos_delete_admins on public.kudos
  for delete to authenticated using (public.is_admin());

-- kudos_recipients: same as kudos.
create policy kudos_recipients_select_members on public.kudos_recipients
  for select to authenticated using (public.is_member());
create policy kudos_recipients_delete_admins on public.kudos_recipients
  for delete to authenticated using (public.is_admin());

-- celebrations: personal dates, admins only.
create policy celebrations_select_admins on public.celebrations
  for select to authenticated using (public.is_admin());
create policy celebrations_insert_admins on public.celebrations
  for insert to authenticated with check (public.is_admin());
create policy celebrations_update_admins on public.celebrations
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy celebrations_delete_admins on public.celebrations
  for delete to authenticated using (public.is_admin());

-- settings: admins only (single row, so no insert/delete policies).
create policy settings_select_admins on public.settings
  for select to authenticated using (public.is_admin());
create policy settings_update_admins on public.settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- admin_allowlist: admins can see it; nobody changes it through the API (owners are added by hand
-- in the database only).
create policy admin_allowlist_select_admins on public.admin_allowlist
  for select to authenticated using (public.is_admin());
