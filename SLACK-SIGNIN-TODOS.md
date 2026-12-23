# Kudos: Sign in with Slack (no Google): progress

Branch `feat/kudos-slack-signin` off `origin/feat/kudos-phase1` @ `9b40df1` (worktree
`/workspace/kudos-app-feat-kudos-slack-signin-wt`). ONE PR into `feat/kudos-phase1`, never `main`;
`vercel.json` `git.deploymentEnabled["feat/kudos-slack-signin"] = false`. No merge, deploy, live
database or Slack writes; the migration is a repo file only. Ends with the review stack (up to 5
rounds, auth / security change). Ticked after every step.

## Steps
- [x] 1. Read the auth code and the Slack (OIDC) provider docs; this plan
- [x] 2. Google → Slack (committed with step 3, they share `session.ts`): `signInWithSlack()`
      (`src/app/login/actions.ts`) calls `signInWithOAuth({ provider: "slack_oidc" })` through the
      same `siteOrigin()` / `/auth/callback?next=` (`NEXT_PUBLIC_SITE_URL` on Vercel); the button
      says "Sign in with Slack". `SessionUser.signInMethod` is `"slack" | "other"` (+ `slackUserId`),
      `authorizeAdmin()` refuses `"other"` as `not_slack`; `signedInWithGoogle()` is gone. Google is
      gone from the UI copy (QR teammate prompts, the poster, the QR code form, comments); env docs
      in step 5
- [x] 3. The gate: `kudosGate()` (`src/lib/auth/slack-gate.ts`, pure) on `slackSignInsOf(user)` (the
      `slack_oidc` identities: `identity.id`, `identity_data.custom_claims["https://slack.com/team_id"]`,
      `identity_data.email` / `email_verified`; never `user_metadata`), the workspace
      (`signInWorkspaceTeamId()`, `src/lib/auth/workspace.ts`: `KUDOS_SLACK_TEAM_ID`, else
      `auth.test` once per server instance with a 5 s timeout, else null = refuse) and the directory
      rows for the sign-in (`rosterCandidates()`, `src/lib/auth/roster.ts`, the user's own RLS
      client). `getSessionState()` (`session.ts`, React `cache()` per request): `signed_out` /
      `refused` (reason) / `ok`; `getSessionUser()` returns only an ok user (or the open-access
      stand-in when signed out). Guards: refused → `/auth/refused` (new GET route: signs out only a
      refused session, then `/not-allowed`; a teammate is sent home), members on admin pages →
      `/not-allowed?reason=admin`. The callback runs `gateSession()` right after the code exchange
      and signs a refused account out. `/not-allowed`: "You're not on the Kudos team" (default),
      "Admins only" (`?reason=admin`), "Sign-in isn't set up yet" (`?reason=setup`, unknown
      workspace). SQL: `20261213000100_kudos_slack_signin.sql` replaces `auth_email()` (Slack
      identity, Slack-verified email = the confirmed account email, team not contradicted by the
      teammate's `people.slack_team_id`; same grants). Test helpers: `auth.identities` in the
      Supabase stub, `actAs()` signs in the way the database's `auth_email()` counts (Slack now,
      Google for suites that stop at an older migration); the older suites' migration-order checks
      expect the new file last
- [x] 4. Roles and the signed-out redirect: `src/proxy.ts` now sends a signed-out GET / HEAD page
      visit to `/login?next=<path + query>` (the refreshed or cleared cookie rides along) unless
      `isPublicPath()` (`src/lib/auth/public-paths.ts`, whole segments only): `/login`, `/auth/*`,
      `/not-allowed`, `/q/*`, `/api/qr/*`, `/api/slack/*`, `/api/cron/*`, `/api/cards/*`, `/_next/*`,
      `/icon.svg`, `/favicon.ico`, `/robots.txt`, `/kudos-types/*`, `/prize-placeholders/*`. No
      redirect with open access on, in demo mode, without Supabase settings, or for POSTs (server
      actions check themselves). Roles unchanged and still decided by the server guards: admin pages
      `requireAdminPage()` (member → `/not-allowed?reason=admin`), admin actions `assertAdmin()` /
      `assertSuperAdmin()`, admin routes 403 (`NotAdminError`; the QR image routes 404 as before).
      The sign-in tab is "Kudos – Sign in" (`metadata.title` "Sign in" + `ROOT_TITLE`). Test:
      `test/slack-signin/proxy.test.ts` (35)
- [x] 5. Staging open access unchanged (`openAccessDecision()` untouched: opt-in, refused with
      `KUDOS_ENVIRONMENT=production`, unset on Vercel or a `KUDOS_PRODUCTION_HOSTS` site; the stand-in
      only for a visitor with no real session; the proxy doesn't redirect while it's on). Removing
      `KUDOS_OPEN_ACCESS` is the only switch once Slack sign-in is set up. Docs: `.env.example`
      (Google keys → `SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_CLIENT_ID` / `_SECRET` for the local CLI,
      `KUDOS_SLACK_TEAM_ID` recommended, where the Client ID / Secret go), README ("Sign in with
      Slack" section with the setup table; staging steps 3 (addresses), 4 (`KUDOS_SLACK_TEAM_ID`
      row), 5.6 (Slack (OIDC) provider), 6 (add yourself via the Home tab, then Sign in with Slack);
      open access; "Sign in with Slack for staging (Avi)" runbook; production and local notes),
      `supabase/config.toml` (`[auth.external.slack_oidc]`), `supabase/README.md`, `slack/manifest.yml`
      (`redirect_urls` only; the sign-in scopes are requested by Supabase at sign-in, see Decision
      12), CLAUDE.md. Test:
      `test/slack-signin/docs.test.ts`
- [x] 6. Tests, local checks (lint, typecheck, test, build, test:built), `vercel.json`, push, ONE PR,
      CI green: PR #27 (https://github.com/Autumn-Lake-Marketing/kudos/pull/27) into
      `feat/kudos-phase1`, CI green at `acd1f81` and `a014f55`.
      Tests (all new under `test/slack-signin/` unless named): `gate.test.ts` (18, the pure rule:
      identity parsing, never `user_metadata`, each refusal and its order, owners on the team too,
      Slack id before email); `session.test.ts` (41, the real session, guards, callback,
      `/auth/refused`, an admin export route and the admin layout on a fake Supabase client:
      signed out, Google / email sign-ins, unverified, wrong or missing workspace, not on the team,
      left, guest, bot, the workspace setting / `auth.test` once / failures not kept / unknown;
      callback signs refused people out, never redirects off the site; `/auth/refused` signs out
      only a refused session; member → "Admins only" page + 403 routes, admin and owner let in,
      an owner's Google sign-in refused; open access on staging, refused in production, never for a
      refused session); `proxy.test.ts` (35); `docs.test.ts` (8); `test/built-app-signin.test.ts`
      (9, `npm run test:built` on the real build: signed-out redirects with `next`, the sign-in tab
      "Kudos – Sign in", public routes); `test/db/auth-guards.test.ts` (Postgres: Google no longer
      counts, Slack does, unverified / unconfirmed / other email / other workspace / spoofed
      metadata refused, linked Google identity harmless, grants). Updated: `open-access.test.ts`,
      `admin-without-slack.test.ts`, `authorize.test.ts`, `guards.test.ts`, 56 session mocks (+
      `getSessionState`), `signInMethod: "slack"`, QR copy. Mutation-checked: dropping the team
      check fails 10, the roster check 6, the callback sign-out 5. Local: lint, typecheck,
      `npm test` (2635 passed, 57 skipped; with `--maxWorkers=4`, the default 8 timed out PGlite
      suites on this VM; they pass alone and the new `auth_email()` adds no measurable time), build,
      `test:built` (11) all green. `vercel.json`: `"feat/kudos-slack-signin": false`
- [x] 7. Review stack (up to 5 rounds), verdict and scores in the PR: **passed in round 5** (Opus 9,
      Codex 9, Grok 10; Gemini Neon force-skipped every round), recorded in PR #27's description.
      Round 1 (Opus 8, Codex 6, Grok 7; Neon skipped): `auth_email()` enforces the whole gate
      (owners, bots, workspace), Slack-id match through the row's email, a Slack failure never signs
      out, local sign-out, admin downloads 403, grants as before. Round 2 (Opus 8, Codex 8, Grok 9):
      email match only for a row no Slack user is linked to, a counted row needs an email,
      `email_verified` must be the JSON true, sign-in scopes out of the install manifest. Round 3
      (Opus 9, Codex 8, Grok 9): every sign-in to our workspace is tried for a Slack-id match before
      the email fallback (Codex F5), stale scope wording (Opus F7 / Grok F5). Round 4 (Opus 9, Codex 8,
      Grok 9): among several Slack-id matches the gate picks the lowest people.id, as auth_email()
      (Codex F6 / Grok F6; both orders tested, and the same setup in Postgres). Round 5 (Opus 9,
      Codex 9, Grok 10): no new findings; Opus F8 / F9 (the email fallback is dead in practice and
      returns the first sign-in) kept as written, harmless and agreed

## What's there today (read in step 1)
- `src/app/login/actions.ts` `signInWithGoogle()`: `signInWithOAuth({ provider: "google" })`,
  `redirectTo` = `siteOrigin()` + `/auth/callback?next=…` (`NEXT_PUBLIC_SITE_URL`; on Vercel never
  the request's Host). Demo / open access skip it.
- `src/app/auth/callback/route.ts`: `exchangeCodeForSession(code)`, then `safeNextPath(next)`.
- `src/lib/auth/session.ts` `getSessionUser()`: `auth.getUser()` (checked with Supabase Auth),
  `signInMethod` "google" / "other" from `signedInWithGoogle()` (app_metadata provider(s) or a
  Google identity); no session + open access = the stand-in.
- `src/lib/auth/authorize.ts` `authorizeAdmin()`: verified email, `signInMethod !== "other"`
  (`not_google`), owner (allowlist) or the role. `guards.ts`: `requireUserPage()` (signed out →
  `/login?next=`, "other" → `/not-allowed`), `requireAdminPage()`, `assertAdmin()`,
  `assertSuperAdmin()`; the role via `roleForEmail()` through the caller's own RLS store.
- SQL: `auth_email()` (`20261116000700_auth_guards.sql`) = the confirmed email of a Google sign-in
  (app_metadata provider / providers); `is_admin()`, `is_member()`, `is_super_admin_user()`,
  `my_person_id()` and every policy key on it.
- `src/proxy.ts`: refreshes the auth cookie only (skips `_next/*`, `favicon.ico`, `api/slack`,
  `api/cron`, `api/cards`).
- Staging open access (`src/lib/open-access.ts`): `KUDOS_OPEN_ACCESS=1` + `KUDOS_ENVIRONMENT=staging`,
  refused for production / unset on Vercel / a `KUDOS_PRODUCTION_HOSTS` site URL.

## Supabase's Slack (OIDC) provider (checked against the docs and the Auth source)
- Provider string `slack_oidc`. Dashboard: Authentication → Sign In / Providers → **Slack (OIDC)**:
  on, the Slack app's Client ID + Client Secret. Slack app: OAuth & Permissions → Redirect URLs
  `https://<project-ref>.supabase.co/auth/v1/callback`. The provider asks Slack for exactly
  `openid`, `email`, `profile` at sign-in (Supabase's doc says to add them as User Token Scopes, but
  Slack wants them in a separate flow from the bot install: Decision 12). Supabase: URL
  Configuration → Redirect URLs must
  list `<site>/auth/callback`, or `redirectTo` is ignored.
- Supabase Auth reads Slack's `openid.connect.userInfo`:
  `https://slack.com/user_id`, `https://slack.com/team_id`, `email`, `email_verified`, `name`,
  `picture`.
- What we read (server-set, from `auth.getUser()`; never `user_metadata`, which the user can edit
  with `updateUser`):
  - **Slack user id**: the `slack_oidc` identity's `id` (= its `provider_id`, also
    `identity_data.sub` / `identity_data.provider_id`).
  - **Team id**: `identity_data.custom_claims["https://slack.com/team_id"]`.
  - **Email verified**: `identity_data.email_verified` (Slack's own claim, always written) AND the
    account's `email_confirmed_at`; the identity's `identity_data.email` must be the account email.
  - Supabase refuses an unverified Slack email itself (`provider_email_needs_verification`) unless
    the project auto-confirms, so the two checks agree.

## Plan
- Pure gate `src/lib/auth/slack-gate.ts`: `slackSignInOf(user)` (the Slack identity, or null) and
  `kudosGate({ signIn, account, workspaceTeamId, candidates })` →
  `{ ok, person }` or `{ ok: false, reason }` with reasons `not_slack`, `unverified_email`,
  `unknown_workspace`, `wrong_workspace`, `not_on_team`.
- Workspace: `KUDOS_SLACK_TEAM_ID`, else `auth.test` with `SLACK_BOT_TOKEN` (one cached client per
  server instance; a success is kept, a failure isn't), else unknown = refuse.
- `getSessionState()` (per request): signed out / refused (reason) / ok (user). `getSessionUser()`
  returns only an ok user (or the open-access stand-in when signed out), so every existing caller
  fails closed on a refused session.
- Guards: signed out → `/login?next=`; refused → `/auth/refused` (signs out a refused session, then
  `/not-allowed`); a member on an admin page → `/not-allowed?reason=admin`; admin actions and routes
  throw `NotAdminError` (routes answer 403).
- Callback: exchange, run the gate, refused → sign out → `/not-allowed`.
- Proxy: a signed-out GET / HEAD page visit → `/login?next=<path>` except the public paths.
- SQL: one migration, `auth_email()` answers only for a Slack sign-in (verified Slack email = the
  account email; not from another workspace than the teammate's saved one).

## Decisions
1. **A Slack session** = the Supabase account has a `slack_oidc` identity and every check runs on
   that identity's server-set data. An account with no Slack identity (Google, email, phone,
   anonymous, SSO) is refused (`not_slack`) and signed out. Supabase links a new Slack sign-in to an
   existing account with the same verified email (e.g. someone's old Google sign-in); that account
   counts through its Slack identity only, and its email must equal the Slack email (an email changed
   later doesn't count). Supabase tokens don't say which provider made a session, so "the account's
   Slack identity" is the strictest check that keeps existing accounts working.
2. **Roster lookup through the signed-in user's own RLS client** (by Slack user id, then email),
   never the service role in the sign-in path. The database's own `auth_email()` gate must pass too,
   so the website gate is never looser than RLS; without the migration everyone is refused (fails
   closed).
3. **Counted** = active, not a guest, not a bot, and saved by the Slack sync with exactly our
   workspace (`slack_team_id`; a row without one doesn't count until the next sync). Owners (the
   allowlist) must be on the roster too. The session's email is the counted row's (so a teammate
   matched by Slack id is found everywhere by it, as in SQL). (Review round 1.)
4. **Refused sessions are signed out by a route handler** (`GET /auth/refused`): Server Components
   can't clear cookies. It signs out only a session the gate refuses (a signed-in teammate who lands
   there is sent home), so a link to it can't sign anyone out.
5. **`/not-allowed`** says "You're not on the Kudos team" (with "Sign in with Slack" to try another
   account); a member sent away from admin gets `/not-allowed?reason=admin` ("Admins only") and stays
   signed in. Its tab title stays static ("Not allowed").
6. **The goal's `/qr/*`** is `/q/<token>` and `/api/qr/<token>/people` in this app; both stay
   public (their own checks: Turnstile, the signed form token, rate limits; internal codes still ask
   for a teammate's sign-in).
7. **Proxy redirect only for GET / HEAD page visits** without a Supabase user; server actions and
   other POSTs reach their own checks (they refuse). No Supabase settings, demo mode or open access:
   the proxy doesn't redirect (as today).
8. **SQL enforces the same gate** (review round 1: a session can call PostgREST directly, and a
   code exchanged outside our callback never meets the website gate): `auth_email()` returns the
   email of the counted row (active, not a guest or bot, `slack_team_id` = the sign-in's team, both
   set) matched by Slack user id, else by email for a row no Slack user is linked to (review round 2:
   never another Slack user's row with a stale email), or null; `email_verified` must be the JSON
   true. Postgres can't read `KUDOS_SLACK_TEAM_ID`,
   so the team is checked against the directory (outsiders are saved inactive guests by the sync);
   the website checks the configured workspace on top.
9. **No `team` hint on the Slack authorize URL** (simplest): someone in several workspaces who picks
   the wrong one gets the friendly page and can try again.
10. **A Slack failure never signs anyone out** (review round 1): with no `KUDOS_SLACK_TEAM_ID`, an
    `auth.test` error throws (the page fails, the callback keeps no session and asks to try again);
    only "no setting and no bot token" refuses. Refused sessions are signed out of this browser only
    (`scope: "local"`); on staging with open access a refused visitor goes home as the stand-in.
11. **Route handlers answer for themselves**: the proxy never redirects `/api/*` or the admin
    downloads (`isRouteHandlerPath()`), so a signed-out download gets 403, not a sign-in page; a
    test walks every `route.ts`.
12. **Sign-in scopes stay out of the install** (review round 2): the manifest lists Sign in with
    Slack's redirect URL only; `openid`, `email`, `profile` are requested by Supabase at sign-in,
    not as User Token Scopes, because Slack wants Sign in with Slack scopes in a separate OAuth
    flow from other scopes ("Install to Workspace" stays bot-only).
13. **Deploy order**: the migration and the code go out together. Old code + new SQL: Google
    sessions see no data. New code + old SQL: everyone is refused (fails closed). Staging with open
    access is unaffected either way (the stand-in reads through the service role).
