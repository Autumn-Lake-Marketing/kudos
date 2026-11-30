# Kudos: celebrations, weekly reminder, analytics segments and data export: progress

Brief: `/workspace/kudos/celebrations-export-brief.md`. Branch `feat/kudos-celebrations-export` off
`origin/feat/kudos-phase1` @ `af9cf28` (the QR recognition merge, PR #22; worktree
`/workspace/kudos-app-feat-kudos-celebrations-export-wt`). ONE PR into `feat/kudos-phase1`, never
`main`. Nothing is deployed, merged or migrated live; no real Supabase, Slack or HTTP call is made
(tests use MemoryStore, PGlite, a throwaway Postgres on CI, fakes and mocks). One migration, a repo
file only: `20261201000300_kudos_celebrations_export.sql`. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`af9cf28` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-celebrations-export"] = false`
- [ ] 2. Migration + types + store + pure rules (celebrations, reminders, segments, report)
- [ ] 3. Birthday privacy + member birthday and opt-outs (site + App Home)
- [ ] 4. Celebrations run upgrade (opt-outs, DM, points) + Admin > Recognition > Celebrations
- [ ] 5. Weekly reminder cron + post + optional DMs + settings
- [ ] 6. Segments CRUD + Analytics filtering
- [ ] 7. Report export: datasets, CSV/zip/xlsx, anonymity, caps, export log
- [ ] 8. README + CLAUDE.md + nav; lint + typecheck + test + build + db-pg locally pre-push
- [ ] 9. Push; ONE PR into `feat/kudos-phase1`; CI green; self-check against the brief's Tests
- [ ] 10. Review stack (BIG: max 5 rounds, target 9/10)

## Decisions
- No TodoWrite tool in this harness: this file is the checklist (as in the surveys, awards and QR builds).
- Migration file `20261201000300_kudos_celebrations_export.sql`: the newest on the base is `20261130000300`, so the brief's name sorts right after it.
