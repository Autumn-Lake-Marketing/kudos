# Kudos roles (Member / Admin / Super admin) + company giving mode: progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/rolesmode-brief.md`. Branch `feat/kudos-giving-mode` off
`origin/feat/kudos-phase1` @ `944cd99` (worktree `/workspace/kudos-app-feat-kudos-giving-mode-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`944cd99` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-giving-mode"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Migration `20261117000300_kudos_roles_and_giving_mode.sql` (live name `kudos_roles_and_giving_mode`): `people_giving_settings.role` (`member` / `admin` / `super_admin`, default `member`; flagged `is_super_admin` rows become `super_admin`, then the flag column is dropped), `settings.giving_mode` (`everyone` / `admins_only`, default `everyone`); `is_admin()` (owners, role admin or super_admin) + new `is_super_admin_user()` (owners, role super_admin), both confirmed Google email of an active non-guest non-bot teammate, SECURITY DEFINER, `search_path = ''`; `create_kudos_with_points()` (so `create_kudos_once()`) refuses a member's points in `admins_only`, keeps an admin's switch / allowance / period, super admin unlimited; `people_giving_settings` writes need `is_super_admin_user()` (RLS); a `settings_giving_guard` trigger refuses changes to the mode, the company default switch / allowance / period and "reset allowances now" unless super admin or owner (service role and migrations pass); `points_config()` also returns `giving_mode`. TS: `KudosRole`, `GivingMode`, `PersonGiving.role` (replaces `isSuperAdmin`), `Settings.givingMode`, `effectiveGiving()` by mode + role (`EffectiveGiving.role`, `.adminsOnly`), `countedRole()`, labels; both stores (`setRole()` replaces `setSuperAdmin()`; MemoryStore mirrors the SQL); `roleForEmail()`, `authorizeAdmin({ role })` with `access` (`owner` / `super_admin` / `admin`), `canManageGiving()`, `assertSuperAdmin()` · `test/db/roles.test.ts` (26), `test/db-pg/roles.test.ts` (4, real Postgres), `src/lib/points/giving-mode.test.ts` (18), `test/supabase-store.test.ts` (+3); the PR #10 suites `test/db/super-admins.test.ts` / `test/db-pg/super-admins.test.ts` now run on the database before this migration (unchanged checks); all 1,212 tests, lint and typecheck green
- [x] 3. Slack (all through `effectiveGiving()` with the mode from the settings row, so the form, `/kudos balance`, help and the send agree): in admin-only mode a member's Give kudos form has no points field, `/kudos balance` shows "to spend" and "received all time" with no "left to give", help doesn't offer `+25`; `/kudos @x +10` from a member goes as a plain kudos with "Only admins can give points right now, so it went without points." (the giving-off behavior); if the mode flips between the check and the save, the database's refusal is shown and nothing is posted; admins get the picker and their own allowance / switch; super admins "Unlimited points to give"; Everyone mode unchanged · `test/slack/giving-mode-flow.test.ts` (12); all 1,224 tests, lint and typecheck green
- [x] 4. Web: Admin > People: a role picker per active teammate (Member / Admin / Super admin, "Save role", a confirm for each change via the new `ActionForm` `confirmByField`; `RoleControl` replaces `SuperAdminControl`), Admin and Super admin badges, a roles legend; regular admins see roles read-only with "Only super admins can change roles." `setRoleAction` (`assertSuperAdmin()`, sets a state, refuses admin / super admin for guests, bots and people who left, last-super-admin guard when there's no owner) replaces `setSuperAdminAction`. Admin > Settings: "Point giving" card with the two-option toggle labeled exactly "Admin-only point giving" / "Everyone point giving" and the brief's help text (`setGivingModeAction`, `assertSuperAdmin()`, confirm); regular admins see the mode and the limits (default switch, allowance, reset period) read-only with "Only super admins can change point limits." and no "Reset allowances now"; `savePointsSettingsAction` refuses a changed limit from a regular admin and saves everything else. Admin > Points → Who can give: read-only rows for regular admins with the note; in admin-only mode a member's row says why and their form keeps their own switch (saving doesn't turn it off). `assertSuperAdmin()` on `savePersonGivingAction`, `resetAllowancesAction`, `setGivingModeAction`, `setRoleAction`. Home: a member has no "Left to give" card in admin-only mode · `test/roles-and-mode.test.ts` (27), `test/action-form.test.ts` (+1), `test/super-admins.test.ts` ported to the role picker (same 18 checks); all 1,252 tests, lint and typecheck green
- [x] 5. README ("Roles: Member, Admin, Super admin" and "Who can give points" under Admins, Super admins updated, Points / Settings bullets, "Turning on roles and admin-only point giving for staging (Avi)", migration list), `supabase/README.md` (migration order), CLAUDE.md (Roles and Giving mode conventions) · `test/docs.test.ts` (+1). Local: `npm run lint` ✓, `npm run typecheck` ✓, `npm test` ✓ (1,271 incl. the multi-connection suites against a throwaway local Postgres 17 on port 55517 in the scratchpad), `npm run build` ✓; diff scanned for secrets (none) and Matter copy (none)
  - Running app (demo mode, fake data, `next dev`, as an owner): Admin → People → Daniel → **Admin** → confirm "Make Daniel Levi an admin? …" → OK → Admin badge and help line; Maya → **Super admin**; Admin → Settings → **Admin-only point giving** → confirm → OK → "Saved: Admin-only point giving. …"; Admin → Points → Who can give: members "Giving off: admin-only point giving is on" with their own switch still on, Daniel (admin) "Giving on · 20 / 100", Maya "Unlimited points to give"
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
- **A member's slash command with points in admin-only mode follows the existing giving-off
  behavior** (the brief: "follow existing giving-off behavior"): the points are refused with a
  friendly line and the kudos goes as a plain kudos ("Only admins can give points right now, so
  it went without points."), never with some points. If the mode changes between the check and
  the save, the database refuses the whole save and nothing is posted (no half-way kudos).
- **`/kudos balance` for a member in admin-only mode** is the giving-off reply: what they can
  spend and what they received all time, no giving line. A member's points still count toward
  the shop (only giving is limited).
- **The role picker is a select + "Save role"** with a browser confirm for a change (the text
  depends on the role picked, `ActionForm` `confirmByField`); saving the role already saved says
  "already" and asks nothing. Guests, bots and people who left get no picker, unless they still
  have a role, which can then only be set back to Member.
- **Last super admin guard**: refused only when no owner exists (the allowlist is never empty
  today, so in practice the confirm dialog is the guard, as the brief says). It's a pure
  `leavesNoSuperAdmin()` with its own tests.
- **Admin > Points for a member in admin-only mode** shows "Giving off: admin-only point giving is
  on"; a super admin can still edit that member's own settings (they apply in Everyone mode), and
  the form shows the member's own switch, not the mode, so saving it never turns their giving off.
- **Regular admins and the points settings form**: the limit fields are shown as text (not
  inputs); a submitted limit that differs from the saved value (a hand-made request, or a page
  from before a demotion) is refused with "Only super admins can change point limits." and
  nothing in the form is saved. An unchanged value passes. The database refuses it too.
- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches: the code needs its migration applied first.

## Needs Avi / staging

- **Apply the migration on staging** (never applied live from here).
