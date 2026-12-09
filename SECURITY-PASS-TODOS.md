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
- [ ] 2. Decide each one (KEEP for `authenticated` / LOCK to `service_role` / INVOKER)
- [ ] 3. `kudos_cancel_redemption`: service role only, the web cancel moved to the service role
- [ ] 4. ONE migration: `search_path = public, pg_temp` on all 28, the grants, the 13 indexes
- [ ] 5. Tests: members can't run locked / admin-only functions, the service role can, kept ones
      still work for the right member, search paths set, the 13 indexes exist
- [ ] 6. lint, typecheck, test, build, `test:built` locally; `vercel.json`; push; ONE PR; CI green
- [ ] 7. Review stack (council, up to 5 rounds); verdict in the PR; stop at ready to merge

## Inventory (step 1)

Clients: **member** = a signed-in teammate's own Supabase session (`getUserStore()`,
`createUserSupabase()`, RLS applies); **admin** = an admin's own session after `assertAdmin()` /
`assertSuperAdmin()` / `requireAdminPage()` (`getAdminDeps()` / `getUserStore()`); **service** =
`createServiceSupabase()` (`getPointsWriter()`, `getSlackDeps()` for Slack and crons, `getQrStore()`,
and the demo / staging open-access stand-ins). **RLS** = the function is called from a row level
security policy, so it runs for every member or admin query on that table. "Checks inside" is what
the function itself refuses.

| # | Function | Callers | Client | Checks inside |
|---|---|---|---|---|
| 1 | `kudos_cancel_redemption(uuid)` | `cancelRedemptionAction` (`src/app/prizes/actions.ts`) → `cancelOwnRedemption()` (`src/lib/data/index.ts`) → `SupabaseStore.cancelRedemption()`. Demo, open access and the Slack Cancel button already use `kudos_cancel_redemption_for()` (service). Tests: `test/db/slack-approvals.test.ts` | member | `my_person_id()` must own the request (via `kudos_cancel_redemption_for()`) |
| 2 | `kudos_challenge_visible(uuid)` | RLS: `kudos_challenges_select`, `kudos_challenge_groups_select` (`/challenges`, `/challenges/[id]`, `src/app/challenges/actions.ts`; `listChallenges()` / `getChallenge()`). Tests: `test/db/awards-challenges.test.ts` | member (RLS) | `is_member()`, `my_person_id()`, live / ended and in the audience, or their own claim |
| 3 | `kudos_clear_my_birthday()` | `/me/celebrations` (`src/app/me/celebrations/actions.ts`) → `ownCelebrations()` → `sessionCelebrations()` → `clearMyBirthday()` | member | `kudos_my_counted_person()` (active, non-guest, non-bot teammate) |
| 4 | `kudos_close_survey_round(uuid)` | Admin > Surveys "Close now" (`src/app/admin/surveys/actions.ts`, `getAdminDeps()`); `runSurveys()` (daily `/api/cron/surveys`, `getSlackDeps()`; a launch via `getPointsWriter()`) | admin + service | service role or `is_admin()` |
| 5 | `kudos_delete_group(uuid)` | Admin > People > Groups (`src/app/admin/people/groups/actions.ts`, `assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 6 | `kudos_delete_segment(uuid)` | Admin > Analytics segments (`src/app/admin/segments-actions.ts`, `assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 7 | `kudos_my_celebrations()` | `/me/celebrations` page and actions → `sessionCelebrations()` → `getMyCelebrations()` | member | `kudos_my_counted_person()` (no row otherwise) |
| 8 | `kudos_rotate_qr_code(uuid, text)` | Admin > Recognition > QR codes (`src/app/admin/recognition/qr-codes/actions.ts`, `assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 9 | `kudos_save_award(uuid, jsonb)` | Admin > Recognition > Awards (`src/app/admin/recognition/awards/actions.ts`, `assertSuperAdmin()`, `getAdminDeps()`); demo seed (`MemoryStore`) | admin (super) | service role or `is_super_admin_user()` |
| 10 | `kudos_save_challenge(uuid, jsonb)` | Admin > Recognition > Challenges (`src/app/admin/recognition/challenges/actions.ts`, `assertAdmin()` / `assertSuperAdmin()` with points, `getAdminDeps()`) | admin | service role or `is_admin()`; points need `is_super_admin_user()` |
| 11 | `kudos_save_group(uuid, jsonb)` | Admin > People > Groups (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 12 | `kudos_save_qr_code(uuid, jsonb)` | Admin > Recognition > QR codes (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 13 | `kudos_save_segment(uuid, jsonb)` | Admin > Analytics segments (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 14 | `kudos_save_survey(uuid, jsonb)` | Admin > Surveys (`src/app/admin/surveys/actions.ts`, `assertAdmin()`, a reward `assertSuperAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()`; a reward needs `is_super_admin_user()` |
| 15 | `kudos_set_award_state(uuid, text)` | Admin > Recognition > Awards (`assertSuperAdmin()`, `getAdminDeps()`) | admin (super) | service role or `is_super_admin_user()` |
| 16 | `kudos_set_challenge_status(uuid, text)` | Admin > Recognition > Challenges (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 17 | `kudos_set_my_birthday(integer, integer)` | `/me/celebrations` actions → `sessionCelebrations()` → `setMyBirthday()` | member | `kudos_my_counted_person()` |
| 18 | `kudos_set_my_celebration_prefs(boolean, boolean)` | `/me/celebrations` actions → `sessionCelebrations()` → `setMyCelebrationPrefs()` | member | `kudos_my_counted_person()` |
| 19 | `kudos_set_qr_code_active(uuid, boolean)` | Admin > Recognition > QR codes (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 20 | `kudos_set_survey_status(uuid, text)` | Admin > Surveys launch / archive (`assertAdmin()`, `getAdminDeps()`) | admin | service role or `is_admin()` |
| 21 | `kudos_survey_invited(uuid)` | RLS: `kudos_surveys_select`, `kudos_survey_questions_select` (`/feedback`, `/feedback/surveys/[roundId]`, `src/app/feedback/surveys/actions.ts`) | member (RLS) | only the caller's own invites / completions (`my_person_id()`) |
| 22 | `kudos_survey_results(uuid)` | Admin > Surveys results page and CSV (`requireAdminPage()` / `assertAdmin()`, `getUserStore()`), `pulseTrend()`, the report (`/admin/export/report`, `assertAdmin()`, `getUserStore()`) | admin | service role or `is_admin()`; the anonymity lock |
| 23 | `kudos_survey_round_invited(uuid)` | RLS: `kudos_survey_rounds_select` (the same survey pages) | member (RLS) | only the caller's own invites / completions |
| 24 | `kudos_surveys_config()` | `/feedback`, `/feedback/surveys/[roundId]` (member), Admin > Surveys pages (admin), all `getUserStore()` | member + admin | service role or `is_member()` |
| 25 | `kudos_visitor_recognitions(uuid, integer)` | Home feed (`src/app/page.tsx`) and `/feedback` (`listVisitorRecognitions()`, `getUserStore()`) | member | service role, `is_member()` or `is_admin()`; approved external notes only, no emails |
| 26 | `my_person_id()` | RLS on `redemptions`, `redemption_codes`, `points_ledger`, `people_giving_settings`, `kudos_survey_invites`, `kudos_survey_completions`, `kudos_groups`, `kudos_group_members`, `kudos_award_givers`, `kudos_challenge_claims`, `kudos_celebration_prefs`, `kudos_celebration_rewards`, the evidence bucket; inside other functions | member (RLS) | returns only the caller's own active person id (Google sign-in, `auth_email()`) |
| 27 | `points_config()` | `getPointsConfig()` on ~30 member and admin pages (`getUserStore()`), Slack and crons (`getSlackDeps()`), the catalog sync | member + admin + service | service role or `is_member()` (no row otherwise) |
| 28 | `points_leaderboard(timestamptz, timestamptz, integer)` | `/leaderboard` (`getShopContext()` → `getUserStore()`) | member | `is_admin()`, or `is_member()` with points and the leaderboard on |

Nothing else calls them: every Supabase client is server-side (no browser client), and no Slack
handler or cron calls any of them except `points_config()` and `kudos_close_survey_round()` (service
role). The threat that matters: a signed-in teammate holds their own session token and the public
anon key, so they can call any function `authenticated` may execute straight through PostgREST
(`/rest/v1/rpc/...`) with any arguments. A function kept for `authenticated` must refuse on its own.
