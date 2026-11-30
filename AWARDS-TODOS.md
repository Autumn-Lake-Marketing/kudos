# Kudos: spot awards and challenges: progress

Brief: `/workspace/kudos/awards-challenges-brief.md`. Branch `feat/kudos-awards-challenges` off
`origin/feat/kudos-phase1` @ `8a989f1` (the surveys merge, PR #20; worktree
`/workspace/kudos-app-feat-kudos-awards-challenges-wt`). ONE PR into `feat/kudos-phase1`, never
`main`. Nothing is deployed, merged or migrated live; no real Supabase, Slack or Storage call is
made (tests use MemoryStore, PGlite, a throwaway Postgres on CI and fakes). One migration, a repo
file only: `20261201000100_kudos_awards_challenges.sql`. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`8a989f1` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-awards-challenges"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Migration + types + store + pure rules (`src/lib/awards`, `src/lib/challenges`)
- [ ] 3. Groups admin (Admin > People > Groups)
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
