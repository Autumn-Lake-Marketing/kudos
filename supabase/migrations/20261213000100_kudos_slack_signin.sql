-- Kudos: Sign in with Slack instead of Google (feat/kudos-slack-signin).
--
-- The website now signs people in with Slack (Supabase Auth's Slack (OIDC) provider,
-- "slack_oidc"), never Google. Row level security keys on auth_email(), so it moves with it, and
-- it enforces the same rule as the website (src/lib/auth/slack-gate.ts), because a signed-in
-- account can call PostgREST directly with its own token and the public anon key:
--
--   auth_email() is the directory email of the signed-in Slack teammate, or null. The account
--   needs a slack_oidc identity whose email Slack verified (identity_data.email_verified is the
--   JSON true) and is
--   the account's confirmed email, and a counted directory row for it: active, not a guest, not a
--   bot, saved by the Slack sync with exactly the workspace of that sign-in
--   (people.slack_team_id = identity_data.custom_claims."https://slack.com/team_id", both set),
--   matched by Slack user id (the identity's provider_id), else by email for a row not linked to
--   any Slack user yet (as upsert_person_from_slack() links only such a row). Owners on the
--   allowlist need that row too. Anything else (Google, email, phone, anonymous, another workspace,
--   not on the team, someone who left, a guest, a bot, a row the sync hasn't given a workspace)
--   gets null, so is_admin(), is_member(), is_super_admin_user(), my_person_id() and every policy
--   and function built on them see nothing. Returning the row's own email (not the account's) keeps
--   all of them on that one teammate when they're matched by Slack user id. The identity's data is
--   written by Supabase Auth from Slack on each sign-in; the account's user_metadata (which the user
--   can change) is never read.
--
-- The website checks the configured workspace too (KUDOS_SLACK_TEAM_ID or auth.test) and reads the
-- directory through these policies.
--
-- Same name, signature, security definer, fixed search path ('') and grants; nothing else
-- changes and no rows are touched. Re-runnable. Apply it together with the code that signs in
-- with Slack: old code + this = Google sessions see nothing; new code without it = everyone is
-- refused. Staging open access reads through the service role, so it works either way. Rows the
-- Slack sync hasn't given a workspace yet can't sign in: run Admin > People > Sync Slack users
-- once first.

create or replace function public.auth_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(p.email)
  from auth.users u
  join auth.identities i
    on i.user_id = u.id
   and i.provider = 'slack_oidc'
   and (i.identity_data -> 'email_verified') = 'true'::jsonb
   and lower(i.identity_data ->> 'email') = lower(u.email)
  join public.people p
    on p.is_active
   and not p.is_guest
   and not p.is_bot
   and p.email is not null
   and p.slack_team_id is not null
   and p.slack_team_id = (i.identity_data -> 'custom_claims' ->> 'https://slack.com/team_id')
   and (p.slack_user_id = i.provider_id or (p.slack_user_id is null and lower(p.email) = lower(u.email)))
  where u.id = auth.uid()
    and u.email is not null
    and u.email_confirmed_at is not null
  order by (p.slack_user_id is not distinct from i.provider_id) desc, p.id
  limit 1
$$;

comment on function public.auth_email() is
  'The directory email of the signed-in Slack teammate: a slack_oidc identity with a Slack-verified email that is the confirmed account email, and an active, non-guest, non-bot people row saved with that sign-in''s workspace (by Slack user id, else by email for a row with no Slack user id); null otherwise. Row level security keys on it (20261213000100_kudos_slack_signin.sql).';

revoke execute on function public.auth_email() from public, anon;
grant execute on function public.auth_email() to authenticated;
