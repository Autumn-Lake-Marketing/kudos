/**
 * Minimal stand-in for the parts of Supabase the migrations rely on: the anon /
 * authenticated / service_role roles, default grants, auth.users, auth.identities and auth.uid(), and the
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
-- raw_user_meta_data is the account's own (the user may change it with updateUser).
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);
-- As in Supabase: one row per sign-in provider linked to an account. identity_data is what the
-- provider said, written by Supabase Auth (for Slack: sub, email, email_verified and
-- custom_claims."https://slack.com/team_id"); provider_id is the provider's user id.
create table auth.identities (
  id uuid primary key default gen_random_uuid(),
  provider_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  identity_data jsonb not null,
  provider text not null,
  email text generated always as (lower(identity_data ->> 'email')) stored,
  unique (provider_id, provider)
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


/** Supabase Auth's provider id for Sign in with Slack, and Slack's team claim inside custom_claims. */
export const SLACK_OIDC = "slack_oidc";
const TEAM_CLAIM = "https://slack.com/team_id";

/** The workspace test sign-ins come from unless a test says otherwise (FakeSlackClient's too). */
export const TEST_TEAM_ID = "T0KUDOS";

export interface SignInOptions {
  /** Supabase confirmed the account's email (default true). */
  confirmed?: boolean;
  /** How they signed in (default Slack). Any other provider gets that identity and no Slack one. */
  provider?: string;
  /**
   * Slack's user id (default: the directory row's for that email, else one made up). Signing in
   * again with the same Slack user moves that identity to the new account, as Supabase relinks it.
   */
  slackUserId?: string;
  /** The workspace Slack says they signed in to (default: the teammate's saved one, else TEST_TEAM_ID). */
  teamId?: string | null;
  /** Slack's email_verified (default true). */
  emailVerified?: boolean;
  /** The email on the Slack identity (default the account email). */
  identityEmail?: string;
  /**
   * Slack sign-ins only (default true): as after a Slack sync, the teammate's row knows its
   * workspace (a missing slack_team_id becomes TEST_TEAM_ID), and an owner on the allowlist has a
   * row on the team (the allowlist alone signs nobody in). False leaves the directory as it is.
   */
  synced?: boolean;
}

/**
 * The statements that create a signed-in account for `email` (as superuser): auth.users and its
 * identity, like Supabase Auth after a sign-in. Run them, then set request.jwt.claim.sub to `id`.
 */
export function signInStatements(id: string, email: string, options: SignInOptions = {}): { text: string; values: unknown[] }[] {
  const provider = options.provider ?? SLACK_OIDC;
  const user = {
    text: "insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values ($1, $2, $3, $4)",
    values: [id, email, options.confirmed === false ? null : new Date().toISOString(), JSON.stringify({ provider, providers: [provider] })],
  };
  if (provider !== SLACK_OIDC) {
    const data = { sub: `${provider}-${id}`, email, email_verified: true };
    return [user, { text: "insert into auth.identities (provider_id, user_id, identity_data, provider) values ($1, $2, $3, $4)", values: [`${provider}-${id}`, id, JSON.stringify(data), provider] }];
  }
  const synced =
    options.synced === false
      ? []
      : [
          {
            text: `update public.people set slack_team_id = '${TEST_TEAM_ID}'
              where email is not null and lower(email) = lower($1::text) and slack_team_id is null`,
            values: [email],
          },
          {
            text: `insert into public.people (email, display_name, is_active, is_bot, slack_team_id)
              select lower($1::text), 'Owner', true, false, '${TEST_TEAM_ID}'
              where lower($1::text) in (select a.email from public.admin_allowlist a)
                and not exists (select 1 from public.people p where p.email is not null and lower(p.email) = lower($1::text))`,
            values: [email],
          },
        ];
  // The team defaults to the one the directory saved for that email (else TEST_TEAM_ID).
  const identity = {
    text: `insert into auth.identities (provider_id, user_id, identity_data, provider)
      select ids.slack_id, $1::uuid,
        jsonb_build_object('sub', ids.slack_id, 'provider_id', ids.slack_id, 'email', $3::text, 'email_verified', $4::boolean,
          'custom_claims', jsonb_build_object('${TEAM_CLAIM}', ids.team_id)),
        '${SLACK_OIDC}'
      from (
        select coalesce($5::text, (select p.slack_user_id from public.people p where p.email is not null and lower(p.email) = lower($2::text)), 'U' || replace($1::uuid::text, '-', '')) as slack_id,
          case when $7::boolean then $6::text
               else coalesce((select p.slack_team_id from public.people p where lower(p.email) = lower($2::text)), '${TEST_TEAM_ID}') end as team_id
      ) ids
      on conflict (provider_id, provider) do update set user_id = excluded.user_id, identity_data = excluded.identity_data`,
    values: [id, email, options.identityEmail ?? email, options.emailVerified ?? true, options.slackUserId ?? null, options.teamId ?? null, options.teamId !== undefined],
  };
  return [user, ...synced, identity];
}
