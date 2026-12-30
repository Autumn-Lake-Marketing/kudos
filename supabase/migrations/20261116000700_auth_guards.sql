-- Kudos review fixes: who the database treats as signed in. Repo file only: apply it by hand when
-- Avi says so (see the README). Replaces two functions (same signatures and grants); no table
-- changes, safe to run more than once.
--
--   1. (review F21) auth_email() only answers for a Google sign-in (the account's provider, or a
--      linked Google identity), so is_admin() / is_member() and every policy built on them ignore
--      any other Supabase Auth sign-in, even if email sign-up were ever left switched on. The app
--      checks the same in TypeScript (src/lib/auth/authorize.ts).
--   2. (review F18) points_config() (security definer, so it can read the admin-only settings
--      row) answers only members, admins and the service role. Anyone else signed in gets no row.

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
    and (
      u.raw_app_meta_data ->> 'provider' = 'google'
      or coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
    )
$$;

create or replace function public.points_config()
returns table (
  points_enabled boolean,
  monthly_allowance integer,
  point_options integer[],
  leaderboard_enabled boolean,
  giving_enabled_default boolean,
  allowance_period text,
  allowance_reset_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.points_enabled, s.monthly_allowance, s.point_options, s.leaderboard_enabled,
         s.giving_enabled_default, s.allowance_period, s.allowance_reset_at
  from public.settings s
  where s.id
    and (
      -- The Slack integration and server code (the role PostgREST switched to, or its JWT claim).
      current_setting('role', true) = 'service_role'
      or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
      or public.is_member()
    )
$$;

revoke execute on function public.auth_email() from public, anon;
grant execute on function public.auth_email() to authenticated;
revoke execute on function public.points_config() from public, anon;
grant execute on function public.points_config() to authenticated, service_role;
