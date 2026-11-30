# Kudos: spot awards and challenges: progress

Brief: `/workspace/kudos/awards-challenges-brief.md`. Branch `feat/kudos-awards-challenges` off
`origin/feat/kudos-phase1` @ `8a989f1` (the surveys merge, PR #20; worktree
`/workspace/kudos-app-feat-kudos-awards-challenges-wt`). ONE PR into `feat/kudos-phase1`, never
`main`. Nothing is deployed, merged or migrated live; no real Supabase, Slack or Storage call is
made (tests use MemoryStore, PGlite, a throwaway Postgres on CI and fakes). One migration, a repo
file only: `20261130000200_kudos_awards_challenges.sql`. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`8a989f1` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-awards-challenges"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Migration `20261130000200_kudos_awards_challenges.sql` (additive; every new object `kudos_*`; the ledger is untouched: the surveys build's `reward` kind already allows `award` / `challenge`, plus two unique indexes so a grant and a claim each pay at most once; one settings column, `last_challenges_date`): tables `kudos_groups` / `kudos_group_members` (counted people only, a trigger), `kudos_awards` (points 0 or 1–100,000, `budget_count` per period or null, period monthly / quarterly / yearly / manual with `budget_reset_at`, active, archived) / `kudos_award_givers` (counted people only) / `kudos_award_grants` (append-only: only the Slack card is added, once), `kudos_challenges` / `kudos_challenge_groups` (a group in use can't be deleted), `kudos_challenge_claims` (decided once: a guard trigger, never deleted), `kudos_challenge_admin_messages` (service role only); the private `kudos-challenge-evidence` bucket (5 MB; png / jpeg / webp / pdf; the claimant and admins read; no member upload policy). Functions: `kudos_award_period_start()` (monthly / quarterly = `points_period_start()`, yearly, manual = the last reset), `kudos_save_group()` / `kudos_delete_group()` (admins), `kudos_save_award()` / `kudos_set_award_state()` (super admins and owners), `kudos_give_award()` (service role; award row `for update`, giver / recipient / message / budget checks, grant + reward with points on, repeat key = `given:false`), `kudos_save_challenge()` (admins; a change of points needs `is_super_admin_user()`), `kudos_set_challenge_status()`, `kudos_end_due_challenges()`, `kudos_submit_challenge_claim()` (person `for no key update`, challenge `for share`; window on the database clock, audience, limit, evidence, own file path only), `kudos_review_challenge_claim()` (claim `for update`; `acted:false` + who on a second click; no self-review; reject needs a reason; one reward on approve with points on), `kudos_withdraw_challenge_claim()`. RLS: no anon; members read awards and grants, their own giver / group rows, live or ended challenges they're in the audience of (or claimed), their own claims. Types in `src/lib/domain/types.ts`, store methods in `store.ts`, `SupabaseStore`, `MemoryStore` (mirror). Pure rules: `src/lib/awards/rules.ts` (`awardWindow()`, `budgetLine()`, `canGiveAward()`, `awardProblem()`), `src/lib/challenges/rules.ts` (`challengeWindow()`, `inAudience()`, `claimRefusal()`, `claimProblem()`, `challengeProblem()`), `src/lib/challenges/evidence.ts` (sniffed type, size, path). Reward labels "Award: …" / "Challenge reward: …" (`rewardLabels()`). Tests: `test/db/awards-challenges.test.ts` (27, PGlite), `test/awards/rules.test.ts`, `test/awards/memory-store.test.ts`, `test/awards/supabase-store.test.ts`; the migration-order tests (`docs`, `gift-pages`, `surveys`, `tables.ts`) now also accept this migration after the surveys one
- [x] 3. Groups admin: Admin > People gets Team / Groups tabs (`PeopleTabs`); `/admin/people/groups` (every admin): add a group (name + tick boxes of counted teammates, `PeopleChecklist`), edit (name, members), delete (with a confirm; refused, and the page says so, while a challenge is aimed at it). Actions `saveGroupAction` / `deleteGroupAction` (`assertAdmin()`, the admin's own session; `parseGroupForm()` in `src/lib/groups/form.ts` refuses someone who left). Tests: `test/awards/groups-admin.test.ts`
- [ ] 4. Admin spot awards: create/edit, givers, budgets, history
- [ ] 5. Give an award: website + Slack App Home modal; channel card + DM; Feedback/Home display
- [ ] 6. Admin challenges: create/edit, groups, dates, evidence, go live + announcement
- [ ] 7. Claims: Slack modal + website with file evidence; review queue + admin DMs (approvals pattern)
- [ ] 8. Daily cron: end expired challenges
- [ ] 9. Analytics counts
- [ ] 10. README + CLAUDE.md; lint, typecheck, test, build; db-pg budget race + double review
- [ ] 11. Push; ONE PR into `feat/kudos-phase1`; CI green; self-check vs the brief's Tests; fix gaps
- [ ] 12. Review stack (BIG: max 5 rounds, target 9/10)

## Decisions
- No TodoWrite tool in this harness: this file is the checklist (as in the surveys build).
- Migration file `20261130000200_kudos_awards_challenges.sql`: the newest on the base is `20261130000100`, so this sorts right after it.
- Budget model: a number of awards per period (`budget_count`, "3 of 4 left this quarter"); points per award are fixed, so it caps points too.
- `kudos_give_award()` takes a 6th argument, `p_timezone` (default `Asia/Hebron`): the app passes `KUDOS_TIMEZONE`, like `create_kudos_with_points()`, so budget periods match the TS windows.
- `kudos_review_challenge_claim()` also takes `p_actor` (the admin's email for "reviewed by"), and refuses a review of your own claim (otherwise an admin could pay themselves a super admin's challenge points).
- A rejection needs a reason (the brief's "Reject (reason)"); an approval note is optional.
- Claimants can withdraw a waiting claim (the brief's `withdrawn` status needed a way in); rejected and withdrawn claims don't count against the per-person limit.
- "Same workspace" in SQL: people from other workspaces and guests are never active (`upsert_person_from_slack()`), so `active, not guest, not bot` covers it; Slack and the site also check `outsider()`.
- Evidence files: the bucket allows 5 MB (the brief), but a server action's request is capped at 4 MB, so the site takes files up to 3.75 MB (the photo uploads' per-request budget). Uploads go through the service role after the sign-in check (no member insert policy), under `claims/<person id>/`, and the claim function accepts only the claimant's own folder.
- Challenges' announcement and award cards are Block Kit (no new public image route).
