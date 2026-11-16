# Kudos review fix-all: F1–F29 + K1–K2: progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/fixall-brief.md`. Findings:
`/workspace/session-monitor/review-stack/reports/kudos-full-2026-11-16.md` (file:line refs against
`5998e83`). Branch `feat/kudos-review-fixes` off `origin/feat/kudos-phase1` @ `5998e83`; the PR goes
into `feat/kudos-phase1`, never `main`.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed; this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-review-fixes"] = false`
- [x] 2. Cherry-pick `409b433` (PR #7) as `a2f8a93` and verify K1 / K2 (both tests fail on `5998e83` code, pass after); pinned the clock in the Analytics page tests (one failed on `5998e83` from Nov 16 on, because the 12-month window follows the real date)
- [ ] 3. High: F1, F2, F3
- [ ] 4. Medium data/concurrency: F4, F5, F6, F8, F11, F12, F13, F15, F16, F17
- [ ] 5. Medium auth/integration: F7, F9, F10, F14
- [ ] 6. Low: F18–F29
- [ ] 7. Migrations reviewed and listed; README / CLAUDE.md updated
- [ ] 8. lint, typecheck, test, build green locally
- [ ] 9. Push; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 10. Review stack (cap 5 rounds); verdict recorded in the PR

## Findings (commit · test)
- [x] K1 linked gift-card amount removal · `a2f8a93` (cherry-pick of `409b433`) · `src/lib/points/prize-form.test.ts`
- [x] K2 repeated `?range=` / `?weeks=` · `a2f8a93` · `test/analytics-ranges.test.ts`
- [ ] F1 Slack kudos idempotency
- [ ] F2 open access production guard
- [ ] F3 no refund on uncertain Tremendous lookup
- [ ] F4 recap / celebration double posts
- [ ] F5 home received-kudos query
- [ ] F6 1000-row truncation + `getPerson`
- [ ] F7 Slack guests / external users
- [ ] F8 reciprocal-gift deadlock
- [ ] F9 open redirect
- [ ] F10 vendor order stays with vendor
- [ ] F11 prize save atomicity + limits
- [ ] F12 idempotent admin point adjustments
- [ ] F13 snapshot Tremendous product at request time
- [ ] F14 admin actions without Slack
- [ ] F15 multi-connection Postgres suite + CI service
- [ ] F16 person upsert race
- [ ] F17 unbounded loads
- [ ] F18 `points_config()` guard
- [ ] F19 concurrent Mark ordered
- [ ] F20 SQL active / not-bot checks
- [ ] F21 Google provider only
- [ ] F22 email linking only for placeholders
- [ ] F23 Tremendous host allowlist
- [ ] F24 apparel stays manual
- [ ] F25 security headers
- [ ] F26 CSV without street / phone
- [ ] F27 site URL in deployed envs
- [ ] F28 escape value names / emoji
- [ ] F29 gift-card codes encrypted at rest

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches.
- **Pinned the clock in the Analytics page tests.** One test (12-month chart dates) read the real
  clock and started failing on Nov 16 2026, independent of any change here. The block now fakes
  `Date` at the file's existing `NOW` (Sunday Nov 15 2026); every assertion is unchanged.

## Needs Avi / staging

- Set `KUDOS_ENVIRONMENT=staging` on kudos-staging **before** this PR deploys there, or open access
  turns off (F2).
