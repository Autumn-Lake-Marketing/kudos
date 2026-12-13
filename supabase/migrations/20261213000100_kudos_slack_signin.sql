-- Kudos: Sign in with Slack instead of Google (feat/kudos-slack-signin).
--
-- The website now signs people in with Slack (Supabase Auth's Slack (OIDC) provider,
-- "slack_oidc"), never Google. Row level security keys on auth_email(), so it moves with it:
--
--   auth_email() is the signed-in account's email only for a Slack sign-in: the account has a
--   slack_oidc identity whose email Slack verified (identity_data.email_verified) and is the
--   account's confirmed email, from a Slack workspace that isn't contradicted by the directory
--   (identity_data.custom_claims."https://slack.com/team_id" must equal the people.slack_team_id
--   the Slack sync saved for the teammate with that email, when one is saved). Anything else
--   (Google, email, phone, anonymous, another workspace) gets null, so is_admin(), is_member(),
--   is_super_admin_user(), my_person_id() and every policy and function built on them see nothing.
--   The identity's data is written by Supabase Auth from Slack on each sign-in; the account's
--   user_metadata (which the user can change) is never read.
--
-- The website runs the full gate on top (src/lib/auth/slack-gate.ts: Kudos' own workspace from
-- KUDOS_SLACK_TEAM_ID or auth.test, and an active, non-guest, non-bot teammate), reading the
-- directory through this function's policies.
--
-- Same name, signature, security definer, fixed search path ('') and grants; nothing else
-- changes and no rows are touched. Re-runnable. Apply it together with the code that signs in
-- with Slack: old code + this = Google sessions see nothing; new code without it = everyone is
-- refused. Staging open access reads through the service role, so it works either way.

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
    and u.email is not null
    and u.email_confirmed_at is not null
    and exists (
      select 1
      from auth.identities i
      where i.user_id = u.id
        and i.provider = 'slack_oidc'
        and i.identity_data ->> 'email_verified' = 'true'
        and lower(i.identity_data ->> 'email') = lower(u.email)
        and not exists (
          select 1
          from public.people p
          where p.email is not null
            and lower(p.email) = lower(u.email)
            and p.slack_team_id is not null
            and p.slack_team_id is distinct from (i.identity_data -> 'custom_claims' ->> 'https://slack.com/team_id')
        )
    )
$$;

comment on function public.auth_email() is
  'The signed-in account''s email, only for a Slack sign-in (slack_oidc identity, Slack-verified email = the confirmed account email, not from another workspace than the teammate''s saved one); null otherwise. Row level security keys on it (20261213000100_kudos_slack_signin.sql).';

revoke execute on function public.auth_email() from public, anon;
grant execute on function public.auth_email() to authenticated, service_role;
