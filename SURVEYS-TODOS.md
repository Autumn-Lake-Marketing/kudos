# Kudos: surveys and a points reward for finishing one: progress

Brief: `/workspace/kudos/surveys-brief.md`. Branch `feat/kudos-surveys` off
`origin/feat/kudos-phase1` @ `f6f700f` (worktree `/workspace/kudos-app-feat-kudos-surveys-wt`).
ONE PR into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live; no
real Supabase, Slack or Tremendous call is made (tests use MemoryStore, PGlite, a throwaway
Postgres and fakes). One migration, a repo file only: `20261130000100_kudos_surveys.sql`.
Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`f6f700f` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-surveys"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Migration + domain types + store interface (`store.ts`), `SupabaseStore`, `MemoryStore`; pure rules in `src/lib/surveys/*` (validation, eNPS, thresholds, scheduling)
- [ ] 3. Ledger kind `reward` (`source` survey / award / challenge, `source_id`) in every balance path + tests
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
