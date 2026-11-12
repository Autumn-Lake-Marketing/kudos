# Admin polish, bulk points, double-checkout fix, lifetime points: progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Brief: `/workspace/kudos/polish-brief.md`. Branch `feat/kudos-admin-polish` off
`origin/feat/kudos-phase1` (`a9b3970`); the PR goes into `feat/kudos-phase1`, never `main`.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-admin-polish-wt` on `feat/kudos-admin-polish` at `a9b3970`; baseline `npm test` green (612); `vercel.json` `git.deploymentEnabled["feat/kudos-admin-polish"] = false` (checked in `test/docs.test.ts`); checklist added
- [ ] 2. Bug: `/kudos balance` missing the "left to give" line (root cause + fix + regression test)
- [ ] 3. Double-checkout: idempotency key + 60s duplicate guard in the DB function, button disabled on submit, auto-approve runs once
- [ ] 4. Lifetime points received in `/kudos balance` and the home points card
- [ ] 5. Active page highlighted in the site and admin nav
- [ ] 6. Simpler Redemptions list with filter tabs + `/admin/redemptions/[id]` detail page with every action
- [ ] 7. Simpler Points page + atomic bulk points
- [ ] 8. lint, typecheck, test, build green; README / CLAUDE.md; push; one PR into `feat/kudos-phase1`; CI green

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches: it carries a new migration that has to be applied first.
