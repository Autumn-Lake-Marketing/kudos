# Kudos roles (Member / Admin / Super admin) + company giving mode: progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/rolesmode-brief.md`. Branch `feat/kudos-giving-mode` off
`origin/feat/kudos-phase1` @ `944cd99` (worktree `/workspace/kudos-app-feat-kudos-giving-mode-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`944cd99` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-giving-mode"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Migration (live name `kudos_roles_and_giving_mode`): `people_giving_settings.role` (from `is_super_admin`), `settings.giving_mode`, `is_admin()` + `is_super_admin_user()`, giving enforced by mode in `create_kudos_with_points()`, RLS so only super admins / owners change limits, roles and mode; PGlite tests
- [ ] 3. Slack: admin-only mode hides points for members (form + `/kudos balance`), refuses member points cleanly; admins limited; super admins unlimited; tests
- [ ] 4. Web: Admin > People role picker with confirm; Admin > Settings giving-mode toggle; limit controls read-only for regular admins; `assertSuperAdmin()` on every write; tests
- [ ] 5. README / CLAUDE.md; `npm run lint`, `typecheck`, `test`, `build` green
- [ ] 6. Push; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 7. Review stack (5 rounds max: it touches permissions); table in the PR; stop at ready-to-merge (never merge)

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches: the code needs its migration applied first.

## Needs Avi / staging

- **Apply the migration on staging** (never applied live from here).
