# Kudos super admins (unlimited giving + admin access): progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/superadmin-brief.md`. Branch `feat/kudos-super-admins` off
`origin/feat/kudos-phase1` @ `1e8c517` (worktree `/workspace/kudos-app-feat-kudos-super-admins-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`1e8c517` = `origin/feat/kudos-phase1`); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-super-admins"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Migration `20261117000200_kudos_super_admins.sql` (live name `kudos_super_admins`): `people_giving_settings.is_super_admin` (default false, flags nobody); `is_admin()` also true for a flagged active, non-guest, non-bot teammate whose email is the signed-in Google user's; `create_kudos_with_points()` (so `create_kudos_once()` too) skips the switch and allowance window for them, every other check kept; writes stay admin-only through the existing policies. TS: `PersonGiving.isSuperAdmin`, `EffectiveGiving.unlimited`, `AllowanceSummary.unlimited` (`unlimitedSummary()`), `checkGive({ unlimited })`, `isSuperAdmin()`; both stores (`setSuperAdmin()`, `savePersonGiving()` keeps the flag; MemoryStore mirrors the SQL) · `test/db/super-admins.test.ts` (22), `src/lib/points/super-admin.test.ts`, `test/supabase-store.test.ts`; all 1,136 tests green
- [x] 3. Slack: the Give kudos form's picker hint is "Unlimited points to give." and offers every amount (also after a template redraw, which re-reads points through `modalPoints()`); `/kudos balance` shows "• *Unlimited points to give*" instead of "X of Y … left"; `/kudos @x +50` and the form send go through past any allowance with no "left to give" line; their switch / the company default don't apply (help offers `+25`); points off, allowed amounts and "not yourself" still refuse · `test/slack/super-admin-flow.test.ts` (7); all 169 Slack tests green
- [ ] 4. Web: Admin > People toggle, badge and help text; Admin > Points hides the allowance inputs and shows "Unlimited"; admin-only server action; tests
- [ ] 5. README / CLAUDE.md; `npm run lint`, `typecheck`, `test`, `build` green
- [ ] 6. Pushed; ONE PR into `feat/kudos-phase1`; GitHub checks green
- [ ] 7. Review stack (5 rounds max: it touches permissions); verdict and table in the PR; stop at ready-to-merge (never merge)

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **The flag lives in `people_giving_settings`** (next to the per-person giving switch), not
  `people`. That table's policies already let only admins write and a member read just their
  own row, and Slack profile syncs (`upsert_person_from_slack()`) never touch it. A row created
  just for the flag leaves everything else null (= the company defaults).
- **The flag counts only for an active teammate who isn't a guest or a bot** (in `is_admin()`,
  `create_kudos_with_points()`, the MemoryStore and `isSuperAdmin()` in TS). Someone who left
  Slack, or a guest, gets no admin access and the normal giving rules, even if flagged.
- **No allowance RPC changes.** There is no Postgres function that reports a person's allowance:
  the app works it out from their `people_giving_settings` row (`effectiveGiving()` /
  `pointsSnapshot()`), which now carries the flag, so "Unlimited" comes from the same place the
  database checks. `points_config()` is company-wide and stays as it is (changing its columns
  means a drop and recreate the running app would notice).
- **`create_kudos_once()` isn't re-created.** It calls `create_kudos_with_points()`, which has
  the new rule; its request key check and signature are unchanged.
- **Their own switch, amount and period are kept** while the flag is on (they don't apply), so
  turning the flag off brings back exactly what they had.
- **Slack wording:** the form hint is exactly "Unlimited points to give." and the balance line
  "• *Unlimited points to give*" (one constant, `UNLIMITED_GIVING_TEXT`). A super admin's "sent"
  reply has no "You have N left" sentence (there's nothing to count). The picker keeps the
  company's normal point options.
- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches: the code needs its migration applied first.

## Needs Avi / staging

- **Apply the migration on staging** (never applied live from here).
- **Turn your own flag on yourself** if you want it (the migration flags nobody).
