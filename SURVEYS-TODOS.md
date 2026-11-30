# Kudos: surveys and a points reward for finishing one: progress

Brief: `/workspace/kudos/surveys-brief.md`. Branch `feat/kudos-surveys` off
`origin/feat/kudos-phase1` @ `f6f700f` (worktree `/workspace/kudos-app-feat-kudos-surveys-wt`).
ONE PR into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live; no
real Supabase, Slack or Tremendous call is made (tests use MemoryStore, PGlite, a throwaway
Postgres and fakes). One migration, a repo file only: `20261130000100_kudos_surveys.sql`.
Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`f6f700f` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-surveys"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Migration `20261130000100_kudos_surveys.sql` (additive; new objects all `kudos_*`; `points_available()` / `points_balances()` replaced with the same signatures to count `reward`): tables `kudos_surveys`, `kudos_survey_questions` (one eNPS per survey, unique index), `kudos_survey_audience`, `kudos_survey_rounds` (unique survey + key; guard: live surveys only, onboarding rounds about one person), `kudos_survey_invites` (guard: counted teammates in the audience only), `kudos_survey_completions` (who finished + the form key), `kudos_survey_responses` (guard: person and time null for anonymous, set for attributed) and `kudos_survey_answers` (responses, answers and completions append-only); settings `surveys_enabled`, `survey_min_responses` (check 3..1000), `surveys_channel_id`, `last_surveys_date`; `kudos_surveys_config()` for members; `kudos_save_survey()` (admins; reward change needs `is_super_admin_user()`; anonymity and questions lock after a response), `kudos_set_survey_status()`, `kudos_close_survey_round()` (waits for in-flight answers), `kudos_submit_survey_response()` (service role; person `for no key update`, round `for share`; completion → response → answers → reward), `kudos_survey_results()` (admins; locked until closed AND ≥ min). RLS: no anon grants, no write grants for signed-in users, members read only what they were invited to, no policy at all for anonymous responses / answers. Types in `src/lib/domain/types.ts`, store methods in `store.ts`, `SupabaseStore` (a non-rule error from submit is reported by code only), `MemoryStore` (mirror). Pure rules: `src/lib/surveys/rules.ts` (limits, labels, `checkSurveyAnswers()`, `surveyProblem()`, `enpsOf()`, `categoryAverages()`, `resultsLock()`, notices, `shuffled()`), `src/lib/surveys/schedule.ts` (pulse periods, onboarding due dates, reminders, closes). Tests: `test/db/surveys.test.ts` (25, PGlite), `test/surveys/rules.test.ts`, `test/surveys/schedule.test.ts`, `test/surveys/memory-store.test.ts`; the migration-order tests (`docs`, `gift-pages`, `prize-order`, `super-give`, `roles`, `tables.ts`) now also accept the surveys migration after the gift card catalog one
- [x] 3. Ledger kind `reward` (`source` survey / award / challenge, `source_id`; check `(kind = 'reward') = (source and source_id set)`, positive, one survey reward per person per round) in every balance path: `balanceOf()` / `lifetimeReceived()` (`math.ts`, so MemoryStore, the web balance, `/kudos-balance` and the App Home), `points_available()` / `points_balances()` (migration), Admin → Points (`Reward`, detail "Survey reward: <title>" via `rewardLabels()` in `src/lib/surveys/ledger.ts`), the ledger CSV (three columns at the end: `source`, `source_id`, `source_label`). The leaderboard keeps counting kudos points only (rewards are treated like positive adjustments, which it never counted). Rewards never use an allowance (`allowanceUsed()` counts gives only). Tests: `test/surveys/reward-ledger.test.ts` (math, leaderboard, allowance, MemoryStore balances, Home page, `/kudos-balance`, Admin → Points, CSV), SQL in `test/db/surveys.test.ts`; the exact-header CSV test gained the three columns
- [ ] 4. Admin > Surveys: list, builder, starter questions, audience, schedule, reward (super admins only)
- [ ] 5. Results: participation, aggregates, eNPS + pulse trend, categories, threshold lock
- [ ] 6. Daily cron `/api/cron/surveys`: rounds, onboarding from start dates, pulse cadence, reminder, close
- [ ] 7. Slack DM + modal + App Home + help line; submit via `kudos_submit_survey_response`
- [ ] 8. Website fallback on Feedback (`/feedback/surveys/[roundId]`); remove "coming soon"
- [ ] 9. Settings: surveys on/off, min responses (≥ 3), channel
- [ ] 10. README + CLAUDE.md; lint, typecheck, test, build; db-pg race + RLS tests
- [ ] 11. Push; ONE PR into `feat/kudos-phase1`; CI green; self-check against the brief's Tests; fix gaps
- [ ] 12. Review stack (BIG: max 5 rounds, target 9/10)

## Decisions
- No TodoWrite tool in this harness: this file is the checklist.
- Leaderboard: rewards don't count (it shows kudos points from teammates; positive adjustments never counted either). Balances, "received all time" and `/kudos-balance` count them.
- `points_available()` and `points_balances()` are existing kudos functions; the migration replaces them in place with the same signatures (the brief asks for them to count rewards). Every new object is `kudos_*`.
- The reward entry has no reason and no `created_by` (rule 3: it says only round + points); its label is looked up from the round when shown.
