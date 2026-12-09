# Kudos: security pass and foreign key indexes: progress

Branch `feat/kudos-security-pass` off `origin/feat/kudos-phase1` @ `1afe4a0` (worktree
`/workspace/kudos-app-feat-kudos-security-pass-wt`). ONE PR into `feat/kudos-phase1`, never
`main`; ONE new migration (a repo file only, never applied here); `vercel.json`
`git.deploymentEnabled["feat/kudos-security-pass"] = false`. Ends with the review stack (up to 5
rounds, security change). Source: the Supabase advisors for Kudos-owned objects
(`/workspace/kudos/security-pass-advisors.md`, pulled 2026-12-09): 28 `SECURITY DEFINER` functions
that `authenticated` may execute (none for `anon`; no mutable search paths), 13 foreign keys with no
index. Touch only Kudos objects (the project is shared). Ticked after every step.

## Steps
- [x] 1. Inventory: every caller of the 28 and its client (below)
- [x] 2. Decide each one (KEEP for `authenticated` / LOCK to `service_role` / INVOKER)
- [x] 3. `kudos_cancel_redemption`: service role only, the web cancel moved to the service role.
      `cancelOwnRedemption()` (`src/lib/data/index.ts`) now always calls
      `kudos_cancel_redemption_for()` through `getPointsWriter()` (demo: `MemoryStore`) with the
      person `cancelRedemptionAction` matched through the member's own RLS session (never an id
      from the form). The unused `cancelRedemption()` store method is gone (`KudosStore`,
      `SupabaseStore`, `MemoryStore`), so nothing can call the locked function by mistake. Test:
      `test/security-pass-cancel.test.ts` (4: service role, the matched person, never a user client;
      the refusal's words; a request that moved on; no `rpc("kudos_cancel_redemption")` anywhere in
      `src`). Mutation-checked: the old user-session path fails 3 of the 4. The grant change is in
      the step 4 migration
- [x] 4. ONE migration: `supabase/migrations/20261209000100_kudos_security_pass.sql` (the 39th
      file, after `20261201000300_kudos_celebrations_export.sql`): `alter function … set search_path
      = public, pg_temp` on all 28 by exact signature; `kudos_cancel_redemption(uuid)` revoked from
      `public`, `anon`, `authenticated` and granted to `service_role` (+ a comment saying so); the
      27 kept re-stated (`revoke … from public, anon`, `grant … to authenticated, service_role`:
      exactly what they had, checked in PGlite); `create index if not exists` × 13. No rows, tables,
      policies or function bodies change; re-runnable. Only Kudos objects. Docs: README "Security
      pass and foreign key indexes for staging (Avi)" (code first, then the file; the re-run note),
      `supabase/README.md`, a CLAUDE.md convention. Older suites' migration-order checks now expect
      it last (awards-challenges, celebrations-export, gift-pages, prize-order, qr-recognition,
      roles, super-give, surveys, the round 1 docs check)
- [x] 5. Tests: `test/db/security-pass.test.ts` (23, PGlite, every migration applied once, in
      order). Static: the last and only new file (39 in all); no row, table, policy, body,
      `security` or `drop` changes; only the 28 and Kudos tables; `search_path = public, pg_temp`
      once per function by its exact signature (28); every grant with its signature (locked one:
      service role only; 27: never `public` / `anon`); the 13 `create index if not exists`
      `<table>_<column>_idx`. Catalog: all 28 still definer with exactly `search_path=public,
      pg_temp`, no overloads; every `SECURITY DEFINER` function in `public` has a fixed search path;
      execute rights per function (anon none, `PUBLIC` none, `authenticated` all but the locked one,
      `service_role` all). Calls: anon gets "permission denied" from all 28; a member's (and an
      admin's, super admin's and owner's) session gets "permission denied" from
      `kudos_cancel_redemption()` even for their own request, and it stays `requested`; a member and
      a guest are refused by all 15 admin-only functions and nothing is written; an admin by the 2
      super-only ones; the service role runs all 28 past every role check (the locked one refuses
      only because it acts for nobody) and cancels a member's request for them (points back once,
      someone else's refused). Kept: a member gets their id, points and surveys settings, the
      leaderboard, visitor notes, and the policies that call the helpers still answer; a stranger
      gets nothing; a member's own birthday and switches (a guest refused); an admin's own session
      saves and deletes a group and a segment and gets past the role check on results and closing a
      round; an owner too; a super admin past the super-only check. Indexes: the 13 exist (exact
      definition), and every foreign key on a Kudos table now leads an index. Re-run: a second run
      changes nothing; re-running the older cancel file re-grants it and running this one again
      locks it. Mutation-checked: without the cancel revoke 4 fail, without one index 4 fail,
      without one search path 2 fail. `test/docs.test.ts`: the staging docs (1 new; the round 1
      order check now expects this file last). `test/db/slack-approvals.test.ts`: a note on why
      its member-session cancel checks still run there (it re-applies the 20261119 files), title
      only, no check changed
- [x] 6. lint, typecheck, test, build, `test:built` locally; `vercel.json`; push; ONE PR; CI green.
      PR: https://github.com/Autumn-Lake-Marketing/kudos/pull/26 (into `feat/kudos-phase1`); CI
      green on `b4a2909` (lint, typecheck, `npm test` with the CI Postgres suite, build,
      `test:built`).
      Local: lint clean, typecheck clean, `npm test` 2520 passed / 48 skipped (the CI-Postgres suite
      and the 2 built-app tests), build ok, `test:built` 2 passed. `vercel.json`
      `deploymentEnabled["feat/kudos-security-pass"] = false` (+ a docs check)
- [x] 7. Review stack (council, up to 5 rounds); verdict in the PR; stop at ready to merge.
      **Passed in round 1** (target 9): Opus 5.5 high (Main Claude) 9/10, GPT-6.1 Sol high
      (Codex) 10/10, Grok 4.7 xhigh fast (Cursor) 9/10; Gemini 4 Neon skipped (forced skip by the
      picker). No blocker or should. Opus nits: F1 (the migration comment said "no lookup
      changes"; function and operator calls also see `public` overloads) fixed, comment-only; F2
      (a mixed-case `people.email` can't cancel from the web) declined: emails are stored
      lowercase and checkout already matches the same way; F3 (the `src` scan for
      `rpc("kudos_cancel_redemption")`) declined: it's the only check that would catch a
      member-session call coming back before production (the PGlite suite proves the database
      refuses, not that the app stopped asking)

## Inventory (step 1)

Clients: **member** = a signed-in teammate's own Supabase session (`getUserStore()`,
`createUserSupabase()`, RLS applies); **admin** = an admin's own session after `assertAdmin()` /
`assertSuperAdmin()` / `requireAdminPage()` (`getAdminDeps()` / `getUserStore()`); **service** =
`createServiceSupabase()` (`getPointsWriter()`, `getSlackDeps()` for Slack and crons, `getQrStore()`,
and the demo / staging open-access stand-ins). **RLS** = the function is called from a row level
security policy, so it runs for every member or admin query on that table. "Checks inside" is what
the function itself refuses.

| # | Function | Callers | Client | Checks inside | Decision |
|---|---|---|---|---|---|
| 1 | `kudos_cancel_redemption(uuid)` | `cancelRedemptionAction` (`src/app/prizes/actions.ts`) → `cancelOwnRedemption()` (`src/lib/data/index.ts`) → `SupabaseStore.cancelRedemption()`. Demo, open access and the Slack Cancel button already use `kudos_cancel_redemption_for()` (service). Tests: `test/db/slack-approvals.test.ts` | member | `my_person_id()` must own the request (via `kudos_cancel_redemption_for()`) | **LOCK** to `service_role` (step 3): the web cancel moves to `kudos_cancel_redemption_for()` through the service role with the person matched from the sign-in, like checkout |
| 2 | `kudos_challenge_visible(uuid)` | RLS: `kudos_challenges_select`, `kudos_challenge_groups_select` (`/challenges`, `/challenges/[id]`, `src/app/challenges/actions.ts`; `listChallenges()` / `getChallenge()`). Tests: `test/db/awards-challenges.test.ts` | member (RLS) | `is_member()`, `my_person_id()`, live / ended and in the audience, or their own claim | **KEEP**: RLS helper; it reads `kudos_challenges`, whose own policy calls it, so INVOKER would recurse |
| 3 | `kudos_clear_my_birthday()` | `/me/celebrations` (`src/app/me/celebrations/actions.ts`) → `ownCelebrations()` → `sessionCelebrations()` → `clearMyBirthday()` | member | `kudos_my_counted_person()` (active, non-guest, non-bot teammate) | **KEEP**: own session; `celebrations` is admin-only under RLS and `kudos_my_counted_person()` is service-only, so INVOKER breaks it |
| 4 | `kudos_close_survey_round(uuid)` | Admin > Surveys "Close now" (`src/app/admin/surveys/actions.ts`, `getAdminDeps()`); `runSurveys()` (daily `/api/cron/surveys`, `getSlackDeps()`; a launch via `getPointsWriter()`) | admin + service | service role or `is_admin()` | **KEEP** (`authenticated`, `service_role`) |
| 5 | `kudos_delete_group(uuid)` | Admin > People > Groups (`src/app/admin/people/groups/actions.ts`, `assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 6 | `kudos_delete_segment(uuid)` | Admin > Analytics segments (`src/app/admin/segments-actions.ts`, `assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 7 | `kudos_my_celebrations()` | `/me/celebrations` page and actions → `sessionCelebrations()` → `getMyCelebrations()` | member | `kudos_my_counted_person()` (no row otherwise) | **KEEP**: as 3 |
| 8 | `kudos_rotate_qr_code(uuid, text)` | Admin > Recognition > QR codes (`src/app/admin/recognition/qr-codes/actions.ts`, `assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 9 | `kudos_save_award(uuid, jsonb)` | Admin > Recognition > Awards (`src/app/admin/recognition/awards/actions.ts`, `assertSuperAdmin()`, `getAdminDeps()`); demo seed (`MemoryStore`) | admin (super) | service role or `is_super_admin_user()` | **KEEP** |
| 10 | `kudos_save_challenge(uuid, jsonb)` | Admin > Recognition > Challenges (`src/app/admin/recognition/challenges/actions.ts`, `assertAdmin()` / `assertSuperAdmin()` with points, `getAdminDeps()`) | admin | service role or `is_admin()`; points need `is_super_admin_user()` | **KEEP** |
| 11 | `kudos_save_group(uuid, jsonb)` | Admin > People > Groups (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 12 | `kudos_save_qr_code(uuid, jsonb)` | Admin > Recognition > QR codes (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 13 | `kudos_save_segment(uuid, jsonb)` | Admin > Analytics segments (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 14 | `kudos_save_survey(uuid, jsonb)` | Admin > Surveys (`src/app/admin/surveys/actions.ts`, `assertAdmin()`, a reward `assertSuperAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()`; a reward needs `is_super_admin_user()` | **KEEP** |
| 15 | `kudos_set_award_state(uuid, text)` | Admin > Recognition > Awards (`assertSuperAdmin()`, `getAdminDeps()`) | admin (super) | service role or `is_super_admin_user()` | **KEEP** |
| 16 | `kudos_set_challenge_status(uuid, text)` | Admin > Recognition > Challenges (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 17 | `kudos_set_my_birthday(integer, integer)` | `/me/celebrations` actions → `sessionCelebrations()` → `setMyBirthday()` | member | `kudos_my_counted_person()` | **KEEP**: as 3 |
| 18 | `kudos_set_my_celebration_prefs(boolean, boolean)` | `/me/celebrations` actions → `sessionCelebrations()` → `setMyCelebrationPrefs()` | member | `kudos_my_counted_person()` | **KEEP**: as 3 (`kudos_celebration_prefs` has no write policy) |
| 19 | `kudos_set_qr_code_active(uuid, boolean)` | Admin > Recognition > QR codes (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 20 | `kudos_set_survey_status(uuid, text)` | Admin > Surveys launch / archive (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` | **KEEP** |
| 21 | `kudos_survey_invited(uuid)` | RLS: `kudos_surveys_select`, `kudos_survey_questions_select` (`/feedback`, `/feedback/surveys/[roundId]`, `src/app/feedback/surveys/actions.ts`) | member (RLS) | only the caller's own invites / completions (`my_person_id()`) | **KEEP**: RLS helper; tells the caller only about their own invites |
| 22 | `kudos_survey_results(uuid)` | Admin > Surveys results page and CSV (`requireAdminPage()` / `assertAdmin()`, `getUserStore()`), `pulseTrend()`, the report (`/admin/export/report`, `assertAdmin()`, `getUserStore()`) | admin | service role or `is_admin()`; the anonymity lock | **KEEP**: anonymous responses have no select policy at all, so only a definer can count them |
| 23 | `kudos_survey_round_invited(uuid)` | RLS: `kudos_survey_rounds_select` (the same survey pages) | member (RLS) | only the caller's own invites / completions | **KEEP**: as 21 |
| 24 | `kudos_surveys_config()` | `/feedback`, `/feedback/surveys/[roundId]` (member), Admin > Surveys pages (admin), all `getUserStore()` | member + admin | service role or `is_member()` | **KEEP**: `settings` is admin-only under RLS |
| 25 | `kudos_visitor_recognitions(uuid, integer)` | Home feed (`src/app/page.tsx`) and `/feedback` (`listVisitorRecognitions()`, `getUserStore()`) | member | service role, `is_member()` or `is_admin()`; approved external notes only, no emails | **KEEP**: `kudos_external_recognitions` / `_recipients` are admin-only under RLS |
| 26 | `my_person_id()` | RLS on `redemptions`, `redemption_codes`, `points_ledger`, `people_giving_settings`, `kudos_survey_invites`, `kudos_survey_completions`, `kudos_groups`, `kudos_group_members`, `kudos_award_givers`, `kudos_challenge_claims`, `kudos_celebration_prefs`, `kudos_celebration_rewards`, the evidence bucket; inside other functions | member (RLS) | returns only the caller's own active person id (Google sign-in, `auth_email()`) | **KEEP**: RLS helper on 13 tables; INVOKER would apply `people`'s `is_member()` policy and turn guests' own id into null |
| 27 | `points_config()` | `getPointsConfig()` on ~30 member and admin pages (`getUserStore()`), Slack and crons (`getSlackDeps()`), the catalog sync | member + admin + service | service role or `is_member()` (no row otherwise) | **KEEP**: `settings` is admin-only under RLS |
| 28 | `points_leaderboard(timestamptz, timestamptz, integer)` | `/leaderboard` (`getShopContext()` → `getUserStore()`) | member | `is_admin()`, or `is_member()` with points and the leaderboard on | **KEEP**: aggregates other people's ledger rows, which members can't read |

Nothing else calls them: every Supabase client is server-side (no browser client), and no Slack
handler or cron calls any of them except `points_config()` and `kudos_close_survey_round()` (service
role). The threat that matters: a signed-in teammate holds their own session token and the public
anon key, so they can call any function `authenticated` may execute straight through PostgREST
(`/rest/v1/rpc/...`) with any arguments. A function kept for `authenticated` must refuse on its own.

## Decisions (step 2)

**27 KEEP, 1 LOCK, 0 INVOKER.** All 28 refuse on their own (table above), so a direct PostgREST call
with a member's token gets the same answer as the app.

- **KEEP for `authenticated`** when the function checks the caller inside and the app calls it with
  a user session (or a policy does). That is 27 of them: 12 admin writers (the only write path, since
  none of their tables has an insert / update / delete policy, so INVOKER would make every admin
  save fail or silently do nothing), 5 RLS helpers or own-session reads, 4 of the teammate's own
  celebration functions, 4 admin / member config and results reads, the leaderboard, and
  `points_config()`. Their grants are re-stated exactly as they are today (revoked from `public`
  and `anon`; `authenticated`, plus `service_role` where it had it), so nothing changes for any
  caller. CLAUDE.md asks for this on purpose: admin writes go "with the admin's own session" so the
  database checks `is_admin()` / `is_super_admin_user()` again.
- **LOCK** only `kudos_cancel_redemption(uuid)` (the goal's step 3): revoked from `public`, `anon`
  and `authenticated`, granted to `service_role` (where it can't do anything, since
  `my_person_id()` is null there; it stays for older callers and because tests re-apply older
  migrations). Its only caller, the web Cancel button, now calls `kudos_cancel_redemption_for()`
  through the service role with the person the server matched from the sign-in. That's the path
  demo mode, staging open access and the Slack Cancel button already take, and it's how checkout
  already works: `requestRedemptionAction` matches `me` through the member's own RLS session
  (`people` only answers a Google-signed-in member), then writes with the service role. The
  function still refuses anyone but the requester and anything not `requested`.
- **INVOKER: none.** Every read-only candidate needs to see rows the caller can't: `settings`,
  `celebrations`, `kudos_external_recognitions`, other people's ledger rows and anonymous survey
  responses are admin-only or have no policy. Others would change behaviour (`my_person_id()` for
  guests) or recurse (`kudos_challenge_visible()` reads the table whose policy calls it).
  `kudos_survey_invited()` / `kudos_survey_round_invited()` could probably work as INVOKER, but
  they only say whether the caller was invited, and INVOKER would add nested RLS to every survey
  row read for no security gain. "If unsure, keep."
- **search_path:** all 28 already had a fixed `search_path = ''` (the advisor lists 0 mutable).
  As asked, the migration sets `public, pg_temp`. Every body schema-qualifies its own tables and
  functions and `pg_catalog` is still searched first, so they resolve as before; `pg_temp` is now
  explicitly last. The one difference from `''` (review round 1, Opus F1): a built-in function or
  operator call also sees overloads in `public`, so a look-alike planted there with a closer
  matching signature could win. Planting one takes DDL on `public`, which PostgREST never runs for
  `authenticated` or `anon` (and since Postgres 15 `PUBLIC` has no `CREATE` on `public`).
- **Migration name:** `20261209000100_kudos_security_pass.sql` (today, after
  `20261201000300_kudos_celebrations_export.sql`, the 38th file).
- **Indexes:** plain `create index if not exists` (not `concurrently`): migrations run in a
  transaction, which can't run a concurrent build, and these tables are small. Named
  `<table>_<column>_idx`; none of the 13 names exists yet.
- **Unchanged, noted:** `points_leaderboard()` trusts `auth.uid() is null`, as the service role
  does. With `anon` revoked, only the service role reaches that branch, so the body stays as it is
  (no function bodies change in this pass).
