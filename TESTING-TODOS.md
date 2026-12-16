# Kudos automated testing and CI gate (MRP-20): progress

Branch `feat/kudos-testing` off `origin/feat/kudos-phase1` @ `74bba21` (the Coach connector, PR #31, is
already merged there; worktree `/workspace/kudos-app-feat-kudos-testing-wt`). ONE PR into
`feat/kudos-phase1`, never `main`. No merge, deploy, live database or Slack writes;
`vercel.json` `git.deploymentEnabled["feat/kudos-testing"] = false`. Ticked after every step.

## Why (Avi, Dec 16)
- Functional bugs should be caught by automated tests before Avi sees anything; his manual review is
  for design and feel only.
- So every PR runs real browser tests of the main flows against a real, throwaway database, and those
  checks can block a merge.

## Steps
- [x] 1. Read the files in the brief; this file (plan, decisions)
- [x] 2. Instructions conflict: CLAUDE.md rule 1 (merge rule); search the repo for other "never merge" rules
- [ ] 3. Test sign-in (`src/lib/test-mode.ts`, `POST /api/test-auth/sign-in`) + unit tests
- [ ] 4. e2e database: Supabase local (CLI) in CI, the e2e seed, snapshot + reset between spec files
- [ ] 5. Playwright e2e: give kudos, redeem (double submit, two tabs), admin overview counts, approve /
  mark redeemed, rewards manager, signed-out redirect
- [ ] 6. CI job `e2e` (same triggers as `checks`), report + diffs uploaded; docs/ci-required-checks.md
- [ ] 7. Screenshot comparisons: the rewards store (member) and the admin overview (admin, rewards manager)
- [ ] 8. Verification guide `.cursor/skills/verify-kudos/SKILL.md`; CLAUDE.md Tests line and README
- [ ] 9. Fleet build rule: acceptance checklist in the PR, screenshots attached, each item pass / fail
- [ ] 10. Local checks (lint, typecheck, test, build, test:built), push, ONE PR, CI green (checks + e2e)
- [ ] 11. Review stack (security / auth / CI change: up to 5 rounds), verdict in the PR; stop at ready-to-merge

## Decisions
