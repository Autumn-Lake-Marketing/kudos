# Kudos V1 launch hardening: progress

Branch `feat/kudos-v1-hardening` off `origin/feat/kudos-phase1` @ `34d79c0` (worktree
`/workspace/kudos-app-feat-kudos-v1-hardening-wt`; scheduled announcements PR #34 is on the base).
ONE PR into `feat/kudos-phase1`, never `main`. One new migration, a repo file only (never applied
anywhere from here). **Not merged by me** (the brief's merge rule: it adds a migration): stop at
ready-to-merge. No deploys, no live database, Slack or email writes; `vercel.json`
`git.deploymentEnabled["feat/kudos-v1-hardening"] = false` from the first push.

## Why (Avi, Dec 21, for the New Year's launch)
1. /rewards/premium-gifts crashed in a demo ("canceling statement due to statement timeout"), and the
   site feels slow.
2. Nobody has walked every page as regular staff.
3. Non-kosher restaurant gift cards (Panera Bread and the rest of `food_and_drink`) must go and stay gone.
4. Rewards managers / approvers want email per request and a weekly digest, each person's choice.
5. A daily price and shipping check that only ever asks an admin.

Out of scope (held for after launch): GIFs on regular kudos, an address validator, an Amazon Business
link, more store brands, editing the preset messages, who may give points, super-admin typed amounts.

## Steps
- [x] 0. Read CLAUDE.md, the files the brief names, test/db, e2e, the verify skill; this file; the
  acceptance checklist in a draft PR
- [ ] 1. Timeout and slowness: RLS role checks once per statement; duplicate reads out; a clear
  "try again" instead of the crash page; plan + visibility tests
- [ ] 2. Regular staff end-to-end pass (Playwright, a real member session); fix what it finds
- [ ] 3. Food gift cards archived and blocked from the sync; the admin's block list
- [ ] 4. Approver email: per-request details and link; weekly digest with its own switch
- [ ] 5. Daily price and shipping check, reviews only
- [ ] 6. Docs: CLAUDE.md, README, verify-kudos skill, .env.example
- [ ] 7. PR: checklist marked with proof, migration named at the top, timings
- [ ] 8. Review stack (Codex, Fable, Grok; Neon skipped for Kudos) ≥ 9, no blockers; stop

## Acceptance checklist
See the PR description (the same rows, marked pass or fail with proof).

## Decisions
(added as they're made)
