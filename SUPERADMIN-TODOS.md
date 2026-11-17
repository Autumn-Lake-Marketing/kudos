# Kudos super admins (unlimited giving + admin access): progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/superadmin-brief.md`. Branch `feat/kudos-super-admins` off
`origin/feat/kudos-phase1` @ `1e8c517` (worktree `/workspace/kudos-app-feat-kudos-super-admins-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`1e8c517` = `origin/feat/kudos-phase1`); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-super-admins"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Migration (`is_super_admin` flag, `is_admin()` via the flag, unlimited giving in `create_kudos_with_points()` / `create_kudos_once()`, admin-only writes) + PGlite tests
- [ ] 3. Slack: Give kudos form and `/kudos balance` say "Unlimited points to give"; tests
- [ ] 4. Web: Admin > People toggle, badge and help text; Admin > Points hides the allowance inputs and shows "Unlimited"; admin-only server action; tests
- [ ] 5. README / CLAUDE.md; `npm run lint`, `typecheck`, `test`, `build` green
- [ ] 6. Pushed; ONE PR into `feat/kudos-phase1`; GitHub checks green
- [ ] 7. Review stack (5 rounds max: it touches permissions); verdict and table in the PR; stop at ready-to-merge (never merge)

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches: the code needs its migration applied first.

## Needs Avi / staging

- **Apply the migration on staging** (never applied live from here).
- **Turn your own flag on yourself** if you want it (the migration flags nobody).
