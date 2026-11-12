# Admin polish, bulk points, double-checkout fix, lifetime points: progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Brief: `/workspace/kudos/polish-brief.md`. Branch `feat/kudos-admin-polish` off
`origin/feat/kudos-phase1` (`a9b3970`); the PR goes into `feat/kudos-phase1`, never `main`.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-admin-polish-wt` on `feat/kudos-admin-polish` at `a9b3970`; baseline `npm test` green (612); `vercel.json` `git.deploymentEnabled["feat/kudos-admin-polish"] = false` (checked in `test/docs.test.ts`); checklist added
- [x] 2. Bug: `/kudos balance` missing the "left to give" line. Fix: `effectiveGiving()` treats a missing company default as on / monthly (off only when someone turned it off); `SupabaseStore.getPointsConfig()` maps a `points_config()` answer without the giving columns to the defaults; `/kudos balance`, the form's picker and help all go through `givingFor()` / `pointsSnapshot()` with the settings row Slack already read (the home card uses the same functions with `points_config()`). Check: `test/slack/balance-giving-line.test.ts` (7; 5 fail on the old code); all 619 tests and lint green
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
- **Root cause of the missing "left to give" line (bug 6).** No person rows and a giving default
  of true can only hide the line if the app didn't *see* that true. `/kudos balance` and the home
  card read the company giving default from `points_config()`; the form's picker read it from the
  `settings` row. `effectiveGiving()` did `own.can_give ?? defaults.givingEnabledDefault`, so an
  answer without `giving_enabled_default` (any `points_config()` that predates the giving-controls
  migration, which drops and recreates it with the new columns; for example the new code running
  before that part of the migration, or an API schema cache still serving the old function) gave
  `undefined`, which read as "giving off" for everyone without a row, while the picker (settings
  row) still showed points. That's the only code path where "no rows + default on" ends with
  `allowance = null`. Fixed in three places: a missing default now means the documented default
  (on, monthly), `getPointsConfig()` fills the giving columns with those defaults when absent, and
  every Slack surface uses the settings row it already has (service role) through the same
  `givingFor()`. I couldn't query staging (read-only SQL isn't available here), so this is from the
  code; if the line is still missing after this ships, check `select * from points_config()` *through
  the API* (PostgREST) and reload its schema cache (`notify pgrst, 'reload schema'`).
