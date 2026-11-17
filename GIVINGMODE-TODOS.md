# Kudos roles (Member / Admin / Super admin) + company giving mode: progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/rolesmode-brief.md`. Branch `feat/kudos-giving-mode` off
`origin/feat/kudos-phase1` @ `944cd99` (worktree `/workspace/kudos-app-feat-kudos-giving-mode-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`944cd99` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-giving-mode"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Migration `20261117000300_kudos_roles_and_giving_mode.sql` (live name `kudos_roles_and_giving_mode`): `people_giving_settings.role` (`member` / `admin` / `super_admin`, default `member`; flagged `is_super_admin` rows become `super_admin`, then the flag column is dropped), `settings.giving_mode` (`everyone` / `admins_only`, default `everyone`); `is_admin()` (owners, role admin or super_admin) + new `is_super_admin_user()` (owners, role super_admin), both confirmed Google email of an active non-guest non-bot teammate, SECURITY DEFINER, `search_path = ''`; `create_kudos_with_points()` (so `create_kudos_once()`) refuses a member's points in `admins_only`, keeps an admin's switch / allowance / period, super admin unlimited; `people_giving_settings` writes need `is_super_admin_user()` (RLS); a `settings_giving_guard` trigger refuses changes to the mode, the company default switch / allowance / period and "reset allowances now" unless super admin or owner (service role and migrations pass); `points_config()` also returns `giving_mode`. TS: `KudosRole`, `GivingMode`, `PersonGiving.role` (replaces `isSuperAdmin`), `Settings.givingMode`, `effectiveGiving()` by mode + role (`EffectiveGiving.role`, `.adminsOnly`), `countedRole()`, labels; both stores (`setRole()` replaces `setSuperAdmin()`; MemoryStore mirrors the SQL); `roleForEmail()`, `authorizeAdmin({ role })` with `access` (`owner` / `super_admin` / `admin`), `canManageGiving()`, `assertSuperAdmin()` · `test/db/roles.test.ts` (26), `test/db-pg/roles.test.ts` (4, real Postgres), `src/lib/points/giving-mode.test.ts` (18), `test/supabase-store.test.ts` (+3); the PR #10 suites `test/db/super-admins.test.ts` / `test/db-pg/super-admins.test.ts` now run on the database before this migration (unchanged checks); all 1,212 tests, lint and typecheck green
- [ ] 3. Slack: admin-only mode hides points for members (form + `/kudos balance`), refuses member points cleanly; admins limited; super admins unlimited; tests
- [ ] 4. Web: Admin > People role picker with confirm; Admin > Settings giving-mode toggle; limit controls read-only for regular admins; `assertSuperAdmin()` on every write; tests
- [ ] 5. README / CLAUDE.md; `npm run lint`, `typecheck`, `test`, `build` green
- [ ] 6. Push; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 7. Review stack (5 rounds max: it touches permissions); table in the PR; stop at ready-to-merge (never merge)

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **The role replaces the flag (dropped).** `people_giving_settings.role` is the one source of
  truth; the migration copies `is_super_admin = true` to `role = 'super_admin'` and then drops the
  column, so nothing can read a stale flag. The site reads rows with `select *`, so the old code
  keeps loading pages in the minutes between the migration and the deploy (super admins just
  show as members there; the database already gives them unlimited points). New code on a
  database without the migration reads the old flag as super admin and the mode as "everyone".
  The PR #10 database suites now build the database up to (not including) this migration, the
  same way the templates suite tests its own migration, so their checks stay as they were.
- **Roles live in `people_giving_settings`** (next to the giving switch and amounts), like the
  flag did: that table's rows are exactly what only super admins may change, Slack profile syncs
  never touch it, and members can read only their own row.
- **Owners** (the allowlist: `ADMIN_EMAILS` / `admin_allowlist`) have super admin permissions on
  the site and in the database (`is_super_admin_user()`), with or without a person row, so nobody
  is locked out and Avi can name the first super admin. **Their giving follows their own person
  row's role**: no unlimited points unless their row is Super admin, and in admin-only mode an
  owner whose row is Member gives no points (they can set their own role in Admin > People).
- **Admin-only point giving only takes points away from members.** Admins keep exactly the
  rules they have in "Everyone" mode: their own switch (or the company default), their allowance
  and reset period. Super admins stay unlimited. A role counts only for an active, non-guest,
  non-bot teammate; anyone else is a member (as in PR #10).
- **Which settings are "limits"** (super admins and owners only): the giving mode, the company
  default giving switch, default allowance and reset period, "reset allowances now", and every
  per-person switch / amount / period / "reset now" and role. The rest of Admin > Settings
  (channels, points on/off, point options, dollar value, leaderboard, prize requests channel,
  gift card approval) stays with every admin, as before.
- **How the database enforces it.** `people_giving_settings` writes: RLS policies on
  `is_super_admin_user()`. The single settings row holds both kinds of setting, so its giving
  columns are guarded by a `before update` trigger (`settings_giving_guard`) that raises unless the
  caller is a super admin or owner; roles that bypass RLS (the service role, used by server code
  after its own checks, e.g. staging open access, and migrations) aren't limited by it.
- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches: the code needs its migration applied first.

## Needs Avi / staging

- **Apply the migration on staging** (never applied live from here).
