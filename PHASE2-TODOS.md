# Phase 2 progress (points and prizes)

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Each step is checked off only after its Check (from the Phase 2 brief) passes.

- [x] 1. Worktree and orientation: on `feat/kudos-phase2`, based on `19b65d2` (`origin/feat/kudos-phase1`); CLAUDE.md has the Phase 2 rules
- [x] 2. Repo-only migrations: ledger, prizes, denominations, variants, images, redemptions, settings, Storage, transactional functions, RLS
- [x] 3. Seed: example catalogue, fake ledger, one redemption per status
- [x] 4. Domain types and pure allowance / balance / estimate math + tests
- [x] 5. Give kudos with optional per-recipient points (`+25`, modal picker); points-off path
- [x] 6. Slack `/kudos balance` and `/kudos prizes`; status DMs; admin notify on new requests
- [x] 7. Employee shop: grid, categories, filters, detail, checkout + address, history, leaderboard
- [x] 8. Admin: add-prize wizard + uploads, duplicate/archive, fulfillment queue, adjustments, budget/rate, CSV, analytics, recap top earners
- [x] 9. FulfillmentProvider + manual provider; dark stubs for Tremendous and Printful; README
- [x] 10. lint, typecheck, test, build green; docs; no secrets or other-product copy
- [x] 11. Push; open one PR into `feat/kudos-phase1`; checks green

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **Points default on.** `settings.points_enabled` defaults to `true` (Phase 2 is the points
  phase); turning it off gives exactly the Phase 1 behavior.
- **Point amounts are the configured options.** Both `/kudos … +25` and the modal only accept
  amounts from the admin's option list (default 0 / 10 / 25 / 50), so the two paths agree.
- **Stock is reserved at request time** and returned on decline, so two people can't both
  request the last unit. Custom prizes have optional stock; apparel stock is per variant.
- **Gift-card codes live in their own table** (`redemption_codes`) with requester/admin-only
  RLS, so nothing that lists redemptions can leak a code.
- **Ledger visibility:** members read only their own ledger entries (points they received or
  gave, their holds, spends and adjustments); who gave whom how many points stays private. The
  leaderboard reads totals through a `points_leaderboard()` function that returns rows to
  members only while points and the leaderboard are on. Admins read everything. Nobody but the
  service-role functions writes, and update/delete/truncate are blocked by triggers.
- **Gift-card denominations are in US dollars** (`value_cents`), matching the points-to-dollar
  budget rate.
- **Donations have one fixed point cost** (like a custom prize) and name the charity in `brand`.
- **`shipped` is optional:** `ordered → delivered` is allowed (e.g. extra PTO or a donation).
- **Adjustments can't take a balance below zero**, and need a reason of 3+ characters.
- **Storage bucket** is `kudos-prize-images` (private, 2 MB per image, png/jpeg/webp/gif); the
  app serves short-lived signed URLs. Policies are scoped to that bucket only.
- **`+N` syntax:** `+N` right after a person is their own amount (`@a +25 @b +10`); a `+N`
  after the last person (or after the value tag) goes to everyone without their own amount
  (`@a @b +10` = 10 each). A bare `+N` counts as points only if N is one of the configured
  amounts and it stands on its own (`+25%` is text); `+N pts` / `+N points` always counts (so
  `+30 pts` gets a clear "not an option" error). "+1 for the demo" stays plain text, so with
  points off it posts exactly as in Phase 1.
- **The modal has one picker, "points for each person"** (same amount for everyone picked);
  different amounts per person are done with the slash command. The picker only lists amounts
  the giver can still afford and shows "N of 100 left, resets on <date>".
- **Points stay private to the people involved:** the public kudos card is unchanged; the
  points appear in each recipient's DM and the giver's confirmation.
- **Plain kudos never touch points** (0 points → the Phase 1 `create_kudos` path), so with
  points off the give flow is exactly Phase 1.
- **Admin notices** go to the fulfillment channel if one is set, otherwise a DM to each
  allowlisted admin who is linked to Slack. They show city and country only (no street address
  or phone). Gift-card codes appear only in the requester's DM (sent once, on shipped, or on
  delivered if shipped was skipped), never in the notification text or admin notices.
- **Manifest:** only the `/kudos` usage hint and descriptions changed (repo file; no live app).
- **Points off hides the shop completely:** shop, redemption and leaderboard pages return 404,
  nav links and home balance cards disappear. Leaderboard off → `/leaderboard` is a 404 too.
- **Checkout is server-rendered:** the detail page's picker submits to a checkout page; the
  redeem action takes the person from the session only, pre-checks for friendly errors, then
  calls the transactional function through the service-role writer.
- **Screenshots** are taken from demo mode (`KUDOS_DEMO_MODE=1`, in-memory fake seed, mocked
  sign-in), not from staging.
- **Add prize** is a two-screen wizard: pick a type, then one form with numbered sections
  (details → photos → cost & options → publish). Apparel has a "quick fill" (sizes × colors ×
  stock each). A prize's type can't change after it's created (duplicate it instead).
- **Stock on edit:** saving a prize writes stock only for fields the admin changed (each
  stock field carries the value it showed), so units reserved while the form was open aren't
  put back. Stock is reserved per request (`stock_reserved`), and a decline returns only a unit
  that request actually took.
- **Restore (unarchive) brings a prize back as a draft**, so it doesn't reappear in the shop.
- **Gift cards are delivered by sending the code** ("shipped" in the queue); they can't skip
  straight from ordered to delivered.
- **Options are identified by their amount or size + color** (never renamed in place), so
  edits can't collide with the database's unique keys.
- **Retired options are deactivated, never deleted** (old redemptions point at them);
  re-adding the same amount or size + color reactivates the old row. Removing a photo deletes
  the image row but keeps the Storage object (duplicated prizes may share it).
- **Catalogue writes use the admin's RLS session** (admin-only policies and Storage upload);
  ledger, redemption and stock writes use the service-role writer after `assertAdmin()`.
- **Exports:** ledger CSV and redemptions CSV (with shipping details for fulfillment,
  estimated USD per row) — never gift-card codes; formula-looking text is neutralized.
- **Weekly recap** adds a "Top point earners" section (top 3 by points received that week)
  only when points are on; with points off the card is identical to Phase 1.
- **Gift-card stub is Tremendous** (the spec allows Tremendous or Tango Card); Tango Card would
  fit the same interface. Apparel stub is Printful.
- **Stubs stay dark even with their flag on:** flag off → `ProviderDisabledError` ("turned
  off… nothing was ordered"); flag on → `ProviderNotImplementedError` ("stub only… no order was
  placed"). Neither makes an HTTP call; a refusal records nothing (no spend, no status change).
- **No automatic Vercel builds of this branch:** `vercel.json` sets
  `git.deploymentEnabled["feat/kudos-phase2"] = false`, because the code needs the Phase 2
  schema first. The staging order is migrations first, then merge. Two automatic branch
  previews were built by the project's Git integration before this guard (not triggered by me,
  not the staging domain); deleting them needs Vercel access, which only Avi has.
- **Seed balances:** every fake person gets a labeled +300 "starting balance" adjustment so
  staging has points to spend, and each fake giver gives at most one monthly allowance (100)
  across the whole 8-week history, so no calendar month is over the limit whenever the seed is
  loaded. The seed never contains gift-card codes.
- **Shipping:** line 2 and region are optional; name, line 1, city, postal code, country and
  phone are required. Tracking links must be `https://`.

## Check log

- After step 11: added the `vercel.json` guard against automatic builds of this branch (plus a
  docs test) and put "migrations first, then merge" in the README and PR. Suite 37 files, 453
  tests.
- Step 11: pushed `feat/kudos-phase2` (new branch, no force); opened
  https://github.com/AutumnAvi/kudos/pull/2 into `feat/kudos-phase1` (PR #1 untouched). GitHub
  CI run 42831214051 on `57355cc`: `checks` pass (npm ci, lint, typecheck, test — 37 files
  passed, build all green). Vercel's Git integration built a preview automatically on push (not
  triggered by me; no production or staging deploy, no migrations applied).
- Review fixes (independent review subagent, model not reported; no model was set): 8 findings
  fixed, each with a test: `+N` parsing (Phase 1 "+1" text, "+25%"), stale stock on prize
  save, unique-key clash when retyping options, restore re-publishing, members reading all gives
  (now own entries + `points_leaderboard()`), negative CSV amounts as text, gift-card code paths,
  and over-restocking on decline (`stock_reserved`). Full suite 37 files, 452 tests.
- Step 10: `npm run lint` exit 0; `npm run typecheck` exit 0; `npm test` → 36 files, 439 tests,
  exit 0; `npm run build` exit 0 (28 routes). README covers Phase 2 (what's new, Slack usage,
  points and the shop, fulfillment providers, "Trying Phase 2 on staging (later)" with the
  migrations and Storage bucket to apply later); `supabase/README.md` lists the Phase 2
  migrations as not applied. Greps: no tracked env files besides `.env.example`; no key-like
  strings (only a test placeholder); no mention of the other product or its Friday ritual
  outside the CLAUDE.md rule itself; no real admin emails in `src/` outside the allowlist
  (Phase 1 tests only).
- Step 9: `test/fulfillment.test.ts` → 14 tests passed: flags off → every type is manual, a full
  gift-card / apparel / custom fulfillment never calls any stub method (spies) or `fetch`;
  direct stub calls → clear "turned off" error; flag on → stub refuses "stub only" and nothing is
  recorded; manual provider passes through and needs a gift-card code; every provider env name
  is in the README, in `.env.example` (empty) and read by the registry; stubs contain no
  `fetch`/URLs. Full suite 36 files, 439 tests; lint and typecheck clean.
- Step 8: `test/admin-points.test.ts` → 26 tests and `src/lib/points/prize-form.test.ts` → 10
  tests passed: every new admin action refuses members and signed-out callers (and the two
  export routes 403), add-prize with denominations + Storage upload, bad photos refused, apparel
  edit (per-variant stock, retire, add; type locked), 40+ variant rows kept on save, duplicate,
  archive/unpublish hide from shop, transitions (approve keeps hold, decline before ordered
  returns points + stock + note DM, decline after ordered refused, ordered spends once, gift-card
  code stored apart and DM'd, https-only tracking), adjustments (reason, never below zero),
  settings validation, spend estimate = spent this month × rate, CSVs without codes, recap top
  earners on / identical Phase 1 card off. Existing recap tests pass. Wizard driven end to end in
  a browser (demo mode) with an upload. Full suite 35 files, 425 tests; lint and typecheck clean.
- Step 7: `test/shop.test.ts` → 17 tests passed (redeem action: hold + admin notice + redirect,
  person always from the session, gift-card amount, apparel address + stock, sold out,
  overspend, signed out / stranger / points off, archived; pages: home cards, grid categories
  and filters, detail options, checkout address only for physical items, My redemptions,
  redemption page privacy + gift-card code, leaderboard month/all-time/off; points off → no
  cards or links and every shop page 404s). Open-access test: points writes use the service
  client. Full suite 33 files, 389 tests; lint clean; `npm run build` passes. Screenshots in
  `docs/screenshots/phase2/` (demo mode; the eight `admin-*` ones were retaken on Dec 17 as the
  e2e super admin, today's layout, so no real address shows in the header).
- Step 6: `test/slack/shop-notify.test.ts` → 14 tests passed with the fake Slack client:
  `/kudos balance` (allowance, balance, holds, shop link), `/kudos prizes` (affordable list,
  closest prize, no site URL), points-off notice, a DM for approve / decline (note, points
  back) / ordered / shipped (tracking, gift-card code once) / delivered, code on delivery when
  shipped is skipped, Slack failures, and admin notices (DM vs channel, nowhere to send).
  Full suite 32 files, 370 tests; lint and typecheck clean.
- Step 5: `test/slack/points-flow.test.ts` → 15 tests passed with the fake Slack client: 0
  points, split per-recipient amounts, shared amounts, allowance exhaustion, option limits,
  self-gift refusal, a database refusal, concurrent gives, points-off rejection (slash, form,
  service, store), and the modal picker. Parser tests cover `+N` and `balance` / `prizes` /
  `help`. All Phase 1 kudos tests still pass. Full suite 31 files, 356 tests; lint clean.
- Step 4: `src/lib/points/{math,catalogue}.test.ts` → 39 tests passed: empty ledger,
  1st-of-month reset with no rollover, timezone edges (Hebron vs UTC vs New York, year end, DST
  month), no overspend, no self-gift, hold → release on decline, ordered → spend without a
  double charge, options/stock/filters, and the status machine. Typecheck clean.
- Step 3: `test/db/seed.test.ts` covers catalogue types (all six spec examples, labeled as
  examples, $10/$25/$50 denominations, size × color variants), generic placeholder SVGs, ledger
  totals (DB `points_available` = sum of entries, none below zero, no giver over 100), and one
  redemption per status with matching hold/spend/release entries. Full suite 28 files, 287 tests
  passed; `npm run typecheck` clean.
- Step 2: `npx vitest run test/db` → 5 files, 66 tests passed (`test/db/points.test.ts`
  asserts RLS + policies on all 7 new tables, the 4 write functions exist with service-role-only
  execute, and the give / hold / release / spend / stock / code-visibility / Storage rules).
  Full suite 28 files, 278 tests passed. No SQL was run against any live Supabase project.
- Step 1: `git worktree list` → `/workspace/kudos-app-feat-kudos-phase2-wt 19b65d2 [feat/kudos-phase2]`;
  `git log -1 --oneline` → `19b65d2 Add env-gated staging open access (no Google login)`.
