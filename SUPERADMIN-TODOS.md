# Kudos super admins (unlimited giving + admin access): progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/superadmin-brief.md`. Branch `feat/kudos-super-admins` off
`origin/feat/kudos-phase1` @ `1e8c517` (worktree `/workspace/kudos-app-feat-kudos-super-admins-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`1e8c517` = `origin/feat/kudos-phase1`); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-super-admins"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Migration `20261117000200_kudos_super_admins.sql` (live name `kudos_super_admins`): `people_giving_settings.is_super_admin` (default false, flags nobody); `is_admin()` also true for a flagged active, non-guest, non-bot teammate whose email is the signed-in Google user's; `create_kudos_with_points()` (so `create_kudos_once()` too) skips the switch and allowance window for them, every other check kept; writes stay admin-only through the existing policies. TS: `PersonGiving.isSuperAdmin`, `EffectiveGiving.unlimited`, `AllowanceSummary.unlimited` (`unlimitedSummary()`), `checkGive({ unlimited })`, `isSuperAdmin()`; both stores (`setSuperAdmin()`, `savePersonGiving()` keeps the flag; MemoryStore mirrors the SQL) · `test/db/super-admins.test.ts` (22), `src/lib/points/super-admin.test.ts`, `test/supabase-store.test.ts`; all 1,136 tests green
- [x] 3. Slack: the Give kudos form's picker hint is "Unlimited points to give." and offers every amount (also after a template redraw, which re-reads points through `modalPoints()`); `/kudos balance` shows "• *Unlimited points to give*" instead of "X of Y … left"; `/kudos @x +50` and the form send go through past any allowance with no "left to give" line; their switch / the company default don't apply (help offers `+25`); points off, allowed amounts and "not yourself" still refuse · `test/slack/super-admin-flow.test.ts` (7); all 169 Slack tests green
- [x] 4. Web: admin access = allowlist or super admin in TS too (`authorizeAdmin(user, { superAdmin })`; `guards.ts` looks the flag up through the caller's own RLS store only after every other check passed, fails closed; `isAdminUser()` for the Admin link on home and the shop pages). Admin > People: "Super admin" badge, help line, "Make super admin" / "Remove super admin" (`SuperAdminControl`, a confirm first via the new `ActionForm` `confirmText`; none offered for guests, bots or people who left) and `setSuperAdminAction` (`assertAdmin()`, sets a state rather than toggling, refuses non-teammates, turning yourself off allowed). Admin > Points: a super admin's row has no switch, amount, period or Reset now, says "Unlimited points to give." with the help line and links to People; the balances table says "Unlimited". Home card: "Left to give: Unlimited" (no meter or reset date) · `test/super-admins.test.ts` (16), `test/action-form.test.ts` (+2); all 1,161 tests, lint and typecheck green
- [x] 5. README ("Super admins" under Admins, Who can give, "Turning on super admins for staging (Avi)", migration list), `supabase/README.md` (migration order), CLAUDE.md (convention) · `test/docs.test.ts`; `test/db-pg/super-admins.test.ts` (real Postgres: 8 concurrent unlimited gives, reciprocal super-admin gives without deadlock, migration re-run as owner). Local: `npm run lint` ✓, `npm run typecheck` ✓, `npm test` ✓ (1,176 incl. the multi-connection suites against a throwaway local Postgres 17 started in the scratchpad), `npm run build` ✓; diff scanned for secrets (none) and Matter copy (none)
  - Running app (demo mode, fake data, `next dev`): as an allowlisted admin, Admin > People → **Make super admin** on Maya → OK → badge, help line and "Maya Cohen is now a super admin…"; Admin > Points → Who can give: her row has no inputs and says "Unlimited points to give."; as Maya: Admin link and home card **Left to give: Unlimited**; Admin > People → **Remove super admin** → Cancel changed nothing, OK removed it and the page went to "Admins only"
- [x] 6. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/10; CI `checks` green on `eb0ea56` (run 44073698516, 3m30s, incl. the Postgres suites on `postgres:16`)
- [x] 7. Review stack (5 rounds max: it touches permissions): **passed in round 2** (Opus 9 · Codex 9 · Gemini Argon 10 · Grok 9, all APPROVE, no open blocker); verdict recorded with `review_pick.py`; table in the PR description. Stopped at ready-to-merge; never merged
  - Round 2 (`59135fa`): Opus 9 · Codex 9 · Gemini Argon 10 · Grok 9, all APPROVE; F1 and F2 confirmed fixed (the extra person read under RLS checked too). Declined: Grok F3 (nit: the Remove confirm for a super admin with no email says they lose admin access they never had; cosmetic, and changing it would need another round).
  - Round 1 (`eb0ea56`): Opus 9 · Codex 9 · Gemini Argon 9 · Grok 8. Fixed: F1 (all four: a flagged teammate who left or became a guest still showed "Unlimited" on the home card, `/kudos balance`, the form and Admin > Points, while the database held them to the normal rules) → `countedGiving()` in `givingFor()`, `prepareKudos()`, Admin > Points and the MemoryStore; F2 (Grok: someone with no email was promised admin access) → the confirm and the success message say there's no admin access without an email. Declined: Opus F2 (the confirm needs JavaScript; a click before the page is interactive posts without it, harmless because the form sets a state rather than toggling) and Opus F3 (the site matches emails as stored, lowercased; Slack sync saves them lowercase, and a mismatch only refuses access).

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
- **Admin access in TypeScript follows the same rule as `is_admin()`.** The admin guards check the
  allowlist first; only someone who passed every other check (signed in, verified email, Google)
  and isn't allowlisted gets the extra lookup (their person row by email, then their own giving
  row, through their RLS-scoped store). If it can't be read, they're treated as not an admin.
  The Admin link on the home and shop pages uses the same check.
- **The People control sets a state, not a toggle** ("Make super admin" sends `on`, "Remove
  super admin" sends `off`), so a double submit can't flip it back. The "simple confirm" is a
  browser OK / Cancel (`ActionForm` `confirmText`); removing yourself says you'll lose admin
  access unless your email is on the allowlist. There is no last-admin guard (the brief: not
  required; the allowlist admins can't be locked out anyway).
- **Who can be made one:** active teammates only (not guests, bots or people who left), in the
  action and the page. A flag that's on can always be removed.
- **Redemption DMs to admins are unchanged** (allowlisted admins only, when no fulfilment channel
  is set): super admins see the queue on the site; setting a fulfilment channel reaches them too.
- **Admin > Points shows "Unlimited"** in the balances table and replaces a super admin's giving
  form with "Unlimited points to give." + the help line + a link to People (where the flag is
  changed). Their saved switch / amount / period stay in the database for if it's turned off.
- **The flag counts only for an active teammate, everywhere it's shown too** (review round 1):
  `countedGiving()` reads the flag as off for someone who left, a guest or a bot before
  `effectiveGiving()`, so the site and Slack never say "Unlimited" to someone the database holds to
  the normal rules. `givingFor()` reads their person row only when the flag is on.
- **No email, no admin access** (review round 1): a teammate without an email in the directory can
  still be made a super admin (unlimited giving in Slack), and the confirm and the result say they
  won't get Kudos admin (it matches their email to the Google sign-in).
- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches: the code needs its migration applied first.

- **Postgres test harness made race-safe (after the review passed; test-only).** On a brand-new
  Postgres the multi-connection suites, running in parallel, could race to create the shared
  `anon` / `authenticated` / `service_role` roles (`duplicate key … pg_authid_rolname_index`); this
  branch adds a third suite, which makes that more likely on CI's fresh `postgres:16`. The stub now
  lets the loser of that race use the other's role. Reproduced by dropping the roles before a run:
  before, 2 suites failed; after, 3 of 3 runs passed. No app code or test check changed.
- **Local Postgres note.** The first local runs of the multi-connection suites went to another
  session's test Postgres that already held port 55432 (this session's own cluster couldn't bind
  it). The harness only creates and drops its own randomly named `kudos_test_*` database there
  (none left behind, checked). Everything was re-run on this session's own cluster (port 55491).

## Needs Avi / staging

- **Apply the migration on staging** (never applied live from here).
- **Turn your own flag on yourself** if you want it (the migration flags nobody).
