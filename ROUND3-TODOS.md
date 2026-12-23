# Round 3 polish: home balance, analytics ranges + chart, Tremendous catalog picker, "Mark redeemed": progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Brief: `/workspace/kudos/round3-brief.md`. Branch `feat/kudos-round3-polish` off
`origin/feat/kudos-phase1` (`d501ecd`, PR #5 merged); the PR goes into `feat/kudos-phase1`, never `main`.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-round3-polish-wt` on `feat/kudos-round3-polish` at `d501ecd`; `vercel.json` `git.deploymentEnabled["feat/kudos-round3-polish"] = false` (checked in `test/docs.test.ts`); baseline `npm test` green (701); checklist added
- [x] 2. Home page balance: pure `src/lib/home/feed.ts` (`shownCount()` for `?feed=` / `?received=` / `?given=`, `listWindow()`, `showMoreHref()`); the team feed starts at 8 and "Show more" adds 8 (cap 120; fetches one extra to know there's more); "Kudos you received" / "Kudos you gave" start at 3 each with their own "Show more" (+5, cap 50). "Show more" is a plain link (`scroll={false}`, so the page stays put; without JavaScript it jumps to the first new item via `#feed-9`), with hidden text naming the list. Layout: `.home-columns` grid, your kudos (2fr) beside the wider feed (3fr) from 720px; below that one column, your cards first, the three counts side by side. `StickySide` (client) keeps the side column in view from 900px, only while it fits in the window. Mobile overflow fixed at 320px (header user area wraps; grids use `min(…, 100%)`). Visual check (demo mode, headless Chrome at 1280 / 800 / 375 / 320): columns end within a few pixels of each other at 1280; no horizontal scroll at any width. Check: `test/home-feed.test.ts` (12), `test/sticky-side.test.ts` (3, jsdom); all 716 tests, lint and typecheck green
- [x] 3. Admin Analytics: pure `src/lib/analytics/ranges.ts` (`RANGES` Last 4 weeks / 3 / 6 / 12 months with ids `4w` `3m` `6m` `12m`, default `3m`; `parseRange()` takes `?range=` or an old `?weeks=N` (4 → 4w, 8 and 12 → 3m, 26 → 6m, more → 12m); `rangeWeeks()` = the week containing today minus N calendar months (new `addMonths()` in `zoned.ts`, clamped to month ends) up to the current week, in `KUDOS_TIMEZONE`; `kudosCsvFilename()` → `kudos-last-6-months-2026-11-15.csv`). Page: range links `/admin?range=6m`, stat notes "Last 6 months" / "With kudos, last 6 months", "Average per week" over the weeks actually in range, "Export CSV (last 6 months)" → `/admin/export?range=6m` (route takes `range` or legacy `weeks`; no param = everything). Chart: pure `src/lib/analytics/axis.ts` (`axisLabels()`: every week up to 8 columns, else month labels at each month's first week ("Sep", "Jan 2027"), every k-th month when they'd touch; `weekAxis()`; `chartSummary()`); `ColumnChart` measures its real width (ResizeObserver) so text stays 11px and labels fit; full date in every bar's `<title>` + aria-label; a hidden text summary via `aria-describedby`; value labels skip the latest bar when it'd touch the peak's; subtitle names the dates ("May 10, 2026 to Nov 21, 2026"). Phone: ranges 2 × 2, By person table scrolls in its card. Visual check (headless Chrome): 4w / 6m / 12m at 1280, 12m at 375, 6m at 320, no overlap, no horizontal scroll. Check: `test/analytics-ranges.test.ts` (36: parsing, legacy weeks, month spans + timezone, label thinning for 3m/6m/12m at 200–1000px, CSV filename, page + export route); all 751 tests, lint and typecheck green
- [x] 4. Tremendous catalog picker. Re-checked the List products docs (`GET /products`; `images[].type` card/logo, `skus[]` min/max/currency_code, `category`/`subcategory` enums); `listProducts()` takes `id` / `country` / `currency` / `subcategory`. Pure `catalog-items.ts` (`toCatalogProduct()`: USD only, logo first, plain short blurb, USD bands; `rangeText()` "$5–$500"; `amountProblem()` "Example Books Card allows $10–$50; $3,000 isn't available."; `filterCatalog()` / `catalogGroups()` / `prizeDefaults()` / `denominationProblem()`). Server-only `catalog.ts` (`loadCatalog()`: off or missing config = no HTTP and a friendly notice; one GET cached in memory for an hour per account (base URL + key hash); "Refresh catalog" bypasses; a failed refresh keeps the last catalog with a warning; admin-safe errors). UI: "Choose from catalog" card on the gift-card new and edit pages (search, category filter, logo grid with blurbs and amounts, "Show more"); new prize: choosing fills empty name / brand / description / image link and links every amount on save (`catalogProduct`, outside the form via `form=`), live warning for typed amounts it doesn't sell; edit: "Use this gift card" for all amounts or one (`setPrizeProductAction`, checks skus first). Amounts table shows logo + name ("Not sold at this amount" flag); raw IDs only under a closed "Advanced" disclosure. Saving checks product IDs + amounts against the catalog when it's loaded. The old "Search Tremendous" action is replaced by the picker; "add its product ID" messages now point at the catalog. No migration. Visual check (local HTTPS fake of `/products` with fake data, no Tremendous call): new + edit at 1280 and 375. Check: `test/tremendous-catalog.test.ts` (24), `test/catalog-picker.test.ts` (5, jsdom), catalog actions in `test/tremendous-fulfil.test.ts`; all 783 tests, lint and typecheck green
- [x] 5. "Mark redeemed" for custom prizes and donations. Repo-only migration `20261115000100_round3_mark_redeemed.sql` (not applied anywhere): `redeem_redemption()` (service role only) locks the row, refuses other prize types, and runs `transition_redemption()` approved → ordered (the one spend) → delivered in one transaction; already delivered returns `{"redeemed": false}` and changes nothing; an older ordered/shipped request just finishes. `redeemRedemption()` in both stores (`MemoryStore` runs both steps with no await between). `redeemRedemptionAction` (admin only; one DM; "Marked redeemed. 300 points are now spent."; a repeat or the losing click of two says "Already redeemed. Nothing changed."). Queue: `primaryAction()` → `{ kind: "redeem", label: "Mark redeemed", note: "This needs to be done manually." }` for approved custom/donation; a gift card bought by hand keeps "Mark ordered" with the same note; apparel and Tremendous gift cards unchanged. List row and detail page show the note directly under the button; detail: "Mark redeemed (spends N pts)" with an optional reference, then "Decline (return points)". Labels: `statusLabel()` / `progressSteps()` / `isOneStepRedemption()` give "Redeemed" (badge, tracker requested → approved → redeemed, history) on the admin list, detail, My redemptions, the request page and the Slack DMs ("… is redeemed. 300 points spent. Enjoy!", "on hold until it's redeemed"). Visual check (demo): list, detail before and after one click. Check: `test/db/mark-redeemed.test.ts` (8, PGlite: one spend, repeat, donation + older ordered, refusals, rollback if the second step fails, no direct calls by signed-in users), `test/mark-redeemed.test.ts` (17: helpers, store, action incl. two clicks at once, pages, DMs, apparel / gift cards unchanged); queue/detail expectations updated in `test/admin-redemptions.test.ts`; all 808 tests, lint and typecheck green
- [x] 6. lint, typecheck, test (808), build green locally; client bundles checked: no Tremendous key name or catalog loader. README (home lists, analytics ranges, Choose from catalog, Mark redeemed, status table, "Turning on the round 3 polish for staging" with the one migration and a test list), `supabase/README.md` (the new migration) and CLAUDE.md (conventions for Mark redeemed, the catalog, analytics ranges, home lists) updated. Greps: no other-product or Friday-ritual names in user-facing copy, no week-count range wording anywhere in src or docs, nothing secret-like in the diff (only the fake test key)
- [x] 7. Pushed; PR https://github.com/AutumnAvi/kudos/pull/6 into `feat/kudos-phase1` (open, not merged); CI green on 0db316e. An independent review found two defects, fixed with regression tests: clearing a saved gift-card amount whose product ID sits pre-filled under "Advanced" was refused ("Amount 2: enter a dollar value") instead of retiring it; a repeated `?range=` (an array from Next) crashed Admin › Analytics. All 811 tests, lint, typecheck and build green locally; pushed for a fresh CI run

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches.
- **Home layout: a grid plus capped lists, with a side column that sticks only when it fits.**
  Capping every list (feed 8, yours 3 + 3) is what makes the two columns end at about the same
  height. A plain CSS `position: sticky` side column would hide its own bottom whenever it's taller
  than the window (and an inner scrollbar cut it off even with room to spare, which I tried and
  dropped), so a tiny client component turns sticky on only when the column fits; without
  JavaScript it's a normal column. "Show more" is a link with the count in the URL (`?feed=16`),
  not a client fetch: it works without JavaScript, survives a reload, and needs no new API.
- **Analytics default is "Last 3 months"** (the old default was 8 weeks; 3 months is the brief's
  first choice and shows at least as much). Old links map to the smallest range that still covers
  them, so `?weeks=8` opens 3 months, not 4 weeks: an old link never shows less than it used to.
  Old CSV links for anything longer than six months get 12 months (the UI never made those).
- **Weekly bars for every range, months on the axis.** 6 and 12 months stay weekly (27 and 54
  bars) rather than monthly: month buckets would start and end with part-months (the range starts on
  a Sunday) and "Average per week", the table and the CSV are all per week. Long ranges label the
  first week of each month ("Sep", "Jan 2027"), and skip months evenly when even those would touch
  (e.g. Feb / May / Aug / Nov at 12 months on a phone). The axis starts at the range start (the
  subtitle says the exact dates) rather than at the first week with data.
- **No migration for the catalog.** Product names and logos are looked up by id in the cached
  catalog, so `prize_denominations.tremendous_product_id` stays the only stored value. When the
  catalog can't load (Tremendous off, not set up, or down) the raw ID shows instead.
- **Catalog cache: in memory, one hour, per server instance.** Simple and testable; on Vercel each
  warm instance keeps its own copy, and "Refresh catalog" reloads it on demand.
- **The picker lists gift cards only** (`merchant_card` and `visa_card`, US dollars), filtered by
  subcategory (Food and drink, Fashion, …) plus "Prepaid cards". Charities, PayPal, Venmo and bank
  transfers are left out: only the gift-card prize type orders through Tremendous (donations are
  fulfilled by hand), so picking a charity for a gift card prize would be wrong.
- **New prize: the pick fills only empty fields** (or ones it filled itself), so nothing the admin
  typed is overwritten, and it applies to every amount without a hand-typed ID. A hand-typed ID
  under Advanced wins for its amount. The image link is Tremendous's own card image for that
  product (shown at runtime, never committed).
- **Edit page: one product for all amounts by default, or one amount at a time**, through its own
  action that refuses (and names) amounts the product doesn't sell instead of linking some of them.
- **"Mark redeemed" is one atomic database call** (`redeem_redemption()`), as the brief recommends:
  the same `transition_redemption()` steps underneath (so the ledger rule "spend once on ordered"
  and every guard still apply), but both in one transaction, so it can't stop half way. It returns
  whether this call did it, so two clicks at once send one DM and one "points are now spent".
- **Which prizes:** custom prizes and donations (the brief's "manual-fulfilment prizes that aren't
  gift cards or apparel"). Pages that don't load the prize tell them apart by the request itself:
  only these have neither a gift card amount nor a size and color.
- **"Redeemed" replaces "Delivered" for these prizes**, and their tracker is requested → approved →
  redeemed. An older custom request that was already marked ordered before this change keeps its
  honest "Ordered" label until an admin finishes it with the same "Mark redeemed" button (no second
  spend).
- **The manual note also shows under "Mark ordered" on a gift card bought by hand** (Tremendous
  off), as the brief allows. Apparel is untouched (no note, same steps), and Tremendous gift cards
  stay automatic (no note).
