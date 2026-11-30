# Kudos: celebrations, weekly reminder, analytics segments and data export: progress

Brief: `/workspace/kudos/celebrations-export-brief.md`. Branch `feat/kudos-celebrations-export` off
`origin/feat/kudos-phase1` @ `af9cf28` (the QR recognition merge, PR #22; worktree
`/workspace/kudos-app-feat-kudos-celebrations-export-wt`). ONE PR into `feat/kudos-phase1`, never
`main`. Nothing is deployed, merged or migrated live; no real Supabase, Slack or HTTP call is made
(tests use MemoryStore, PGlite, a throwaway Postgres on CI, fakes and mocks). One migration, a repo
file only: `20261201000300_kudos_celebrations_export.sql`. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`af9cf28` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-celebrations-export"] = false`
- [x] 2. Migration `20261201000300_kudos_celebrations_export.sql` (additive; `kudos_*` objects only; constraints on existing tables named `kudos_*`): birth years cleared (`update public.celebrations set year = null where kind = 'birthday'`, staging holds test data only) then refused (`kudos_celebrations_birthday_no_year_check`); `kudos_celebration_prefs` (no row = both posts on; members read their own, admins all; writes only through `kudos_set_my_celebration_prefs()` (session) / `kudos_set_celebration_prefs_for()` (service role)); `kudos_set_my_birthday()` / `kudos_clear_my_birthday()` / `kudos_my_celebrations()` (the signed-in counted teammate only, year always null, Feb 29 allowed); ten settings columns (`kudos_settings_*` checks: upcoming 1–30, points 0–10,000, weekday 0–6 default 4 = Thursday, the channel id) and the guard trigger `kudos_settings_celebration_points_guard` (celebration points: super admins and owners only); the ledger's `kudos_points_ledger_source_check` re-added with `celebration`; `kudos_celebration_rewards` (unique person / kind / year, append-only) and `kudos_grant_celebration_reward()` (service role; person `for no key update`; nothing while points are off, for 0, without the date, for guests / bots / people who left; a retry returns `already`); `kudos_analytics_segments` + `kudos_save_segment()` / `kudos_delete_segment()` (admins; groups must exist; unique names); `kudos_export_log` (append-only; admins read) + `kudos_log_export()` (service role, typed filters only). Types, store interface, `SupabaseStore`, `MemoryStore` (mirror). Pure rules: `src/lib/celebrations/prefs.ts`, `upcoming.ts`, `rewards.ts`; `src/lib/reminders/schedule.ts`; `src/lib/analytics/segments.ts`; `src/lib/analytics/report/` (`types.ts`, `params.ts`, `datasets.ts`, `write.ts`); the kudos, ledger, redemption and survey CSV builders now share row builders with the report (same output). `rewardLabels()` names celebration rewards. Libraries: `exceljs` 4.4.0 and `fflate` 0.8.3 (both MIT, pinned exact). Tests: `test/db/celebrations-export.test.ts` (26, PGlite), `test/celebrations-export/rules.test.ts`, `test/celebrations-export/memory-store.test.ts`; the migration-order tests and `test/db/tables.ts` accept the new file last
- [ ] 3. Birthday privacy + member birthday and opt-outs (site + App Home)
- [ ] 4. Celebrations run upgrade (opt-outs, DM, points) + Admin > Recognition > Celebrations
- [ ] 5. Weekly reminder cron + post + optional DMs + settings
- [ ] 6. Segments CRUD + Analytics filtering
- [ ] 7. Report export: datasets, CSV/zip/xlsx, anonymity, caps, export log
- [ ] 8. README + CLAUDE.md + nav; lint + typecheck + test + build + db-pg locally pre-push
- [ ] 9. Push; ONE PR into `feat/kudos-phase1`; CI green; self-check against the brief's Tests
- [ ] 10. Review stack (BIG: max 5 rounds, target 9/10)

## Decisions
- No TodoWrite tool in this harness: this file is the checklist (as in the surveys, awards and QR builds).
- Migration file `20261201000300_kudos_celebrations_export.sql`: the newest on the base is `20261130000300`, so the brief's name sorts right after it.
- Celebration rewards have no foreign key to the ledger row (`ledger_id` is unique, written in the same transaction): a foreign key into `points_ledger` would make the ledger's own truncate guard answer with a foreign-key error instead of "append-only".
- Libraries: `exceljs` 4.4.0 (MIT, the brief's preference) for the workbook and `fflate` 0.8.3 (MIT) for the zip of CSVs, pinned exact like the other dependencies.
