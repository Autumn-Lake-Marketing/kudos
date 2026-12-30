# Admin polish, bulk points, double-checkout fix, lifetime points: progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Brief: `/workspace/kudos/polish-brief.md`. Branch `feat/kudos-admin-polish` off
`origin/feat/kudos-phase1` (`a9b3970`); the PR goes into `feat/kudos-phase1`, never `main`.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-admin-polish-wt` on `feat/kudos-admin-polish` at `a9b3970`; baseline `npm test` green (612); `vercel.json` `git.deploymentEnabled["feat/kudos-admin-polish"] = false` (checked in `test/docs.test.ts`); checklist added
- [x] 2. Bug: `/kudos balance` missing the "left to give" line. Fix: `effectiveGiving()` treats a missing company default as on / monthly (off only when someone turned it off); `SupabaseStore.getPointsConfig()` maps a `points_config()` answer without the giving columns to the defaults; `/kudos balance`, the form's picker and help all go through `givingFor()` / `pointsSnapshot()` with the settings row Slack already read (the home card uses the same functions with `points_config()`). Check: `test/slack/balance-giving-line.test.ts` (7; 5 fail on the old code); all 619 tests and lint green
- [x] 3. Double-checkout. Repo-only migration `20261112000100_checkout_once.sql` (not applied anywhere): `redemptions.request_key` (unique per person); `request_redemption()` gets an optional key (a repeat returns the first redemption) and refuses the same prize + option from the same person within 60 s (not declined), both under the existing person lock; new `request_redemption_once()` (service role) also returns `created`. The checkout page renders a one-time key (`randomUUID()`), the action looks it up first and calls `placeRedemption()`; only a new redemption notifies admins and starts auto-approve. `autoApproveGiftCard()` only approves a request still `requested` and stands down if another run got there first. `CheckoutForm` disables the button from the first click and ignores a second submit until a result comes back (no effect; still posts before hydration). `MemoryStore` mirrors it. Check: `test/db/checkout-once.test.ts` (12, incl. running the migration twice and concurrent calls), `test/double-checkout.test.ts` (7, one order with auto-approve on), `test/checkout-form.test.ts` (3, jsdom; the double-submit test fails on the old form); older DB tests age earlier requests past the minute, the concurrent no-overspend test uses five different prizes; all 641 tests, lint and typecheck green
- [x] 4. Lifetime points: pure `lifetimeReceived()` in `math.ts`, on `pointsSnapshot().received`; `/kudos balance` adds "• *N points* received all time" (with :tada: once there are some), the home balance card shows "N points received all time" (it replaces the old "earned all time", which went down with deductions). Check: `test/lifetime-points.test.ts` (3) and the home page test; all 644 tests, lint and typecheck green
- [x] 5. Active nav: pure `isActivePath()` (`src/lib/nav/active.ts`, whole-segment prefix match; Home and Analytics exact) and a client `NavLink` (`usePathname()`, `aria-current="page"` + `active` class) in the main nav and the admin tabs. Main nav: the current page is a filled brand pill; admin tabs: brand-colored, tinted and underlined. Works on nested routes (`/admin/redemptions/[id]` → Redemptions, `/prizes/[id]/checkout` → Prizes). Test mocks of `next/navigation` gained `usePathname: () => null`. Check: `test/active-nav.test.ts` (26); all tests and lint green
- [ ] 6. Simpler Redemptions list with filter tabs + `/admin/redemptions/[id]` detail page with every action
- [x] 7. Points page: tabs from `?tab=` (Balances default: stat tiles, balances, recent ledger; Give points: "Many people at once" + "One person"; Who can give: the per-person rows), each with one line of help; the other panels are `hidden`, so links work without JavaScript. Bulk points: client `BulkPointsForm` (checkbox list with search, "Select everyone" / "Select all N shown" / "Clear shown", picks survive a search, one amount + one reason, live preview "Add 25 points to each of 6 people: 150 points in all.", a below-zero warning naming who, Review → Confirm with a guard so one double click can't do both), `bulkAdjustPointsAction` (admin only, dedupes, ≤ 1000 people) → `adjustPointsBulk()` → new repo-only migration `20261112000200_bulk_points.sql` with `adjust_points_bulk()` (service role; locks everyone in id order, the same checks as `adjust_points()` for all, names everyone who'd go below zero, then one `adjust` row each, or nothing). `MemoryStore` mirrors it. "Added 25 points to 6 people." Check: `test/db/bulk-points.test.ts` (6), `test/bulk-points.test.ts` (9), `test/bulk-points-form.test.ts` (4, jsdom); all 700 tests, lint and typecheck green
- [x] 8. lint, typecheck, test (701), build green locally; README / supabase README / CLAUDE.md updated; pushed; PR https://github.com/AutumnAvi/kudos/pull/5 into `feat/kudos-phase1` (open, not merged); CI green (run 43225232297: lint, typecheck, test, build)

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
- **The one-minute duplicate check runs after the balance check**, so someone who can't afford a
  second one still hears "Not enough points" (the existing message), and only a request that would
  otherwise go through is refused as a duplicate. Declined requests don't count.
- **A repeat of the same checkout key always shows the first request**, even after the minute, and
  even if its own hold now leaves too few points (the action looks the key up before its friendly
  checks). The key is per checkout page render, so a fresh page is a fresh request.
- **Two functions instead of changing the old one's return type:** `request_redemption()` keeps
  returning the row (the running app calls it with five named arguments, which still works), and
  `request_redemption_once()` returns `{created, redemption}` for the new checkout.
- **Older DB tests that ask for the same prize again within seconds** now move earlier requests back
  61 seconds first ("a minute later"); they test other rules. The concurrent "never spends more
  than the balance" test uses five different prizes so it still tests overspending.
- **"Received all time" = points from kudos + admin additions.** Spending, holds and admin
  deductions don't lower it (a deduction fixes a mistake, it isn't something they collected; the
  balance still reflects it). It's derived from the ledger like everything else, no stored total.
- **Active nav is a small client component** (`usePathname()`), because the admin layout stays
  mounted across admin pages and couldn't know the current tab on the server. "Admin" in the main
  nav stays lit on every admin page; "My redemptions" is not lit on Admin > Redemptions.
- **Bulk points refuse the whole batch if anyone would go below zero** (and name them), rather
  than skipping those people: all or nothing is what the brief asks for, and a partial batch is
  easy to miss. The form warns before sending, using the balances it was rendered with; the
  database checks again under the lock.
- **Points tabs are server-rendered panels** (`?tab=balances|give|who`) with the inactive ones
  `hidden`, so every existing form still works the same and old links to /admin/points open on
  Balances. The single-person adjustment stays ("One person") next to the bulk form.
- **Independent review** (a separate agent, read-only) found nothing serious. Fixed from it: a
  repeat submit that loses the race to its own first one now shows that request instead of "not
  enough points" / "out of stock"; apparel at "ordered" has no one-click "Mark shipped" in the
  list (the row says "Add the tracking link" and the page has the field, as before); a malformed
  id on `/admin/redemptions/[id]` is a 404. Noted for the PR: apply both migrations before the
  code ships (checkout and bulk points call the new functions).
