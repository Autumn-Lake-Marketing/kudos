import { PGlite } from "@electric-sql/pglite";
import { readMigrations, readSeed } from "./migrations";

/**
 * Minimal stand-in for the parts of Supabase the migrations rely on: the anon /
 * authenticated / service_role roles, default grants, auth.users and auth.uid(), and the
 * Storage tables (storage.buckets / storage.objects with RLS on, as in Supabase).
 */
const SUPABASE_STUB = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz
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

export async function createDatabase(options: { seed?: boolean } = {}): Promise<PGlite> {
  const db = await PGlite.create();
  await db.exec(SUPABASE_STUB);
  for (const m of readMigrations()) await db.exec(m.sql);
  if (options.seed) await db.exec(readSeed());
  return db;
}

let userCounter = 0;

/** Create an auth user and switch the session to it, like a signed-in Supabase request. */
export async function actAs(db: PGlite, email: string, options: { confirmed?: boolean } = {}) {
  await db.exec("reset role");
  userCounter += 1;
  const id = `99999999-0000-4000-8000-${userCounter.toString().padStart(12, "0")}`;
  await db.query("insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)", [
    id,
    email,
    options.confirmed === false ? null : new Date().toISOString(),
  ]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec("set role authenticated");
}

export async function actAsAnon(db: PGlite) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.exec("set role anon");
}

export async function actAsSuperuser(db: PGlite) {
  await db.exec("reset role");
}
