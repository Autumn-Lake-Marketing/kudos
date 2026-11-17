/**
 * Minimal stand-in for the parts of Supabase the migrations rely on: the anon /
 * authenticated / service_role roles, default grants, auth.users and auth.uid(), and the
 * Storage tables (storage.buckets / storage.objects with RLS on, as in Supabase). Shared by the
 * PGlite harness (test/db/pglite.ts) and the multi-connection Postgres suite (test/db-pg).
 */
export const SUPABASE_STUB = `
-- Roles are cluster-wide in a real Postgres (the multi-connection suite makes a fresh database
-- in a shared server), so create them only once. On a brand-new server the suites (running in
-- parallel) can race to create them; the one that loses just uses the other's.
do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    begin create role anon nologin noinherit; exception when duplicate_object or unique_violation then null; end;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    begin create role authenticated nologin noinherit; exception when duplicate_object or unique_violation then null; end;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    begin create role service_role nologin noinherit bypassrls; exception when duplicate_object or unique_violation then null; end;
  end if;
end
$roles$;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
-- As in Supabase: raw_app_meta_data holds the sign-in provider ("provider", and "providers" for
-- every linked one).
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_app_meta_data jsonb not null default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key,
  name text not null unique,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid,
  metadata jsonb,
  created_at timestamptz not null default now(),
  unique (bucket_id, name)
);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

