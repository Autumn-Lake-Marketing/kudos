# Kudos: the Rewards store: progress

Branch `feat/kudos-rewards-store` off `origin/feat/kudos-phase1` @ `7f5d8f3` (worktree
`/workspace/kudos-app-feat-kudos-rewards-store-wt`). ONE PR into `feat/kudos-phase1`, never
`main`. One new migration, a repo file only (never applied anywhere from here); no deploys, live
database or Slack calls; `vercel.json` `git.deploymentEnabled["feat/kudos-rewards-store"] = false`.
Ticked after every step.

Why (Avi, Dec 15): Rewards is one grid behind category pills, and the cards are uneven (premium
gift photos have mixed shapes, `.prize-card-media` is 4:3 with `object-fit: cover`). He wants a
real store: a page to choose a category from, some featured and new items, and every item in its
own same-size boxed card. Calm, premium, our own wording and art.

## Steps
- [x] 1. Read the shop, catalogue, store, admin and test files; this plan
- [x] 2. Migration `20261215000100_kudos_rewards_featured.sql` (`prizes.is_featured boolean not null default false`, add if not exists; nothing else); `Prize.isFeatured`, read by both stores (`r.is_featured === true`, so a database without the column reads every reward as unfeatured), `setPrizeFlags()` takes `isFeatured`; Admin > Prizes (list and a prize's page): Feature / Unfeature through `setPrizeFlagsAction` (`assertAdmin()`, the admin's RLS store, revalidates the shop and every store page) and a Featured pill. `test/db/rewards-featured.test.ts` (8): the last migration, only the column; boolean / not null / default false, old rows unfeatured; runs twice and keeps choices; a member can't set it, an admin (role) can; members read it only on shop rewards, visitors nothing; `save_prize()` keeps it on an edit and a new reward starts unfeatured; the catalog sync never touches it. The suites that pin the last migration now expect this one after Slack sign-in (positions shifted by one, 40 → 41 files). `SupabaseStore.getPrize()` answers null for a non-UUID id without a query (an unknown `/rewards/<word>` is a 404, not a database error); `test/catalog-sync-store.test.ts` reads UUID ids
- [x] 3. Pure helpers in `src/lib/shop/storefront.ts`: `CATEGORY_SLUGS` / `categoryFromSlug()` / `categoryPath()`, `storeHref()` (shopHref()'s query with the category in the path), `legacyShopHref()`, `newPrizeIds()` (30 days; a gift card by its brand's first card), `featuredAndNew()`, `newGiftCards()`, `homeRows()` (4 each, each reward once on the home), `categoryTiles()` (members: non-empty only; admins: all), `itemCount()`, `balanceParts()` / `balanceText()` (`dollarsFor()` / `formatUsd()`); the "Newest first" sort (`?sort=newest`) in `catalogue.ts`. `test/storefront.test.ts` (16)
- [x] 4. `RewardCard` (one card everywhere: square picture box, 2-line name, brand line kept, points with "from" / `SalePrice`, status at the bottom; Featured / New / category tags with the existing Example and Sale ones), `StoreCategoryView` for the five category pages and All rewards (breadcrumb, count, balance, gift card subcategory chips, one toolbar with the same fields and parameters, brand sections), `StoreFeaturedView` (`/rewards/featured`); `ShopView.tsx` removed. Old `?category=` links redirect (see Decisions). The shop tests that rendered the old grid now render the page that link lands on (`test/store-pages.ts`); every check kept, hrefs updated to the new addresses
- [x] 5. `StoreHome` at `/rewards` and `/prizes`: "Rewards", the balance and its dollar value, My redemptions, a search (to All rewards), category tiles (pictures: a 2 × 2 mosaic, one picture, or our line art), New gift cards (See all → Gift cards, newest first) and Featured and new (See all → `/rewards/featured`), each hidden when empty. The item page's breadcrumb links to `/rewards/<slug>`
- [x] 6. Styles: one `.store-*` block at the end of `globals.css` (plus `.pill.featured` for Admin > Prizes). The page is a size container: cards are 2 / 3 / 4 columns by the page's width (the sidebar counts); the home's rows show one line (4, or 3 at 3 columns; 2 × 2 on a phone). Square picture wells (`object-fit: contain`, light neutral well, `mix-blend-mode: multiply` so white product backgrounds blend in, the same well in dark mode), name clamped to 2 kept lines, brand line kept, status pinned to the bottom, equal heights per row; tiles share the row (`auto-fit`), wider tiles get a wider well (a container query on the tile); visible focus rings, reduced motion respected. Demo mode features two rewards and adds five fake gift cards (our own drawings) so both rows show. Checked in `next dev` demo mode with headless Chrome at 1440 px and 390 px, light and dark
- [x] 7. `test/rewards-store.test.ts` (25; one checks that an edit keeps the switch and a copy starts unfeatured, as `save_prize()`: `MemoryStore.savePrize()` now mirrors that): the home (balance with dollars, no point value, unmatched sign-in, tiles for members and admins with Empty, rows with 4 cards each and each reward once, See all links, badges, `/prizes`, no buying details on any store page), old links (every category, `/prizes`, filters kept; the item breadcrumb; unknown words 404), category pages (only their category, breadcrumb, count, toolbar; the uniform card's parts in order; filters, search, sort incl. Newest first, subcategory, grouping; a stray `?category=`; category tags only where categories mix; empty category), Featured and new (order, empty, unpublished never shown), the Feature switch (members and signed-out refused, admin feature / unfeature, Admin > Prizes buttons), points off = 404 everywhere, tab titles. `test/rewards-store-docs.test.ts` (3). Updated on purpose (the old grid moved): `shop`, `shop-sort`, `catalog-sync-shop` (+1 home test), `cancel-and-stock`, `prize-order`, `product-page`, `round1/premium-flow`, `round1/sidebar-pages` now render the page the old link lands on (`test/store-pages.ts`) and assert the new hrefs; every check kept. Local: lint, typecheck, build and `test:built` (11) pass; `npm test` 2,660 passed, except 7 PGlite suites whose `beforeAll` hit the 60 s hook timeout while the box was loaded (load average 6 on 8 cores); those 7 files pass on their own (60 tests)
- [x] 8. `vercel.json` (`feat/kudos-rewards-store: false`); pushed; ONE PR into `feat/kudos-phase1` with screenshots: https://github.com/Autumn-Lake-Marketing/kudos/pull/28; self-review of the diff (fixed: `MemoryStore.savePrize()` now mirrors `save_prize()` for the switch; CLAUDE.md names `storeHref()`); CI green on `58a1b1a`; review stack (no Gemini Neon, as asked): round 1 Opus 9, Codex 8, Grok 8, then fixes (the Feature confirmation says it leads Featured and new while the reward is in the shop; README: the toolbar is on the category pages and All rewards; a demo comment back above its function; the brand-date limit written down, Decision 6)

## Routes
| URL | What | Tab |
| --- | --- | --- |
| `/rewards`, `/prizes` | Rewards home: balance, category tiles, New gift cards, Featured and new, search | Kudos – Rewards |
| `/rewards/gift-cards` | Gift cards (subcategory chips `?group=`) | Kudos – Gift cards |
| `/rewards/premium-gifts` | Premium gifts | Kudos – Premium gifts |
| `/rewards/apparel` | Apparel | Kudos – Apparel |
| `/rewards/experiences` | Experiences | Kudos – Experiences |
| `/rewards/give-back` | Give back | Kudos – Give back |
| `/rewards/all` | Every category with the toolbar (home search lands here) | Kudos – All rewards |
| `/rewards/featured` | Featured and new, all of them | Kudos – Featured and new |
| `/rewards/[id]` | The item page (unchanged but the breadcrumb) | the item's name |
| `/rewards/history`, `/redemptions` | My redemptions (unchanged) | |
| `/rewards?category=…`, `/prizes?category=…` | 307 to the category page, keeping `q`, `group`, `min`, `max`, `stock`, `sort`, `view` | |
| `/rewards?q=…` (filters, no category) | 307 to `/rewards/all` with them | |

## Files
- `supabase/migrations/20261215000100_kudos_rewards_featured.sql` (new)
- `src/lib/domain/types.ts`: `Prize.isFeatured?` (two lines at the end of `Prize`; see Decisions)
- `src/lib/data/supabase-store.ts`, `memory-store.ts`, `store.ts`: read `is_featured`; `setPrizeFlags()` takes `isFeatured`; `getPrize()` answers null for a non-UUID id (Supabase)
- `src/app/admin/points-actions.ts` (`feature` / `unfeature`), `src/app/admin/prizes/page.tsx` (button + "Featured" pill)
- `src/lib/shop/storefront.ts` (new, pure), `src/lib/points/catalogue.ts` (the "Newest" sort)
- `src/components/shop/RewardCard.tsx`, `StoreHome.tsx`, `StoreCategoryView.tsx`, `StoreParts.tsx` (new); `ShopView.tsx` removed
- `src/app/rewards/{gift-cards,premium-gifts,apparel,experiences,give-back,all,featured}/page.tsx` (new); `src/app/rewards/page.tsx`, `src/app/prizes/page.tsx`
- `src/components/shop/PrizeDetailView.tsx` (breadcrumb)
- `src/app/globals.css` (a `.store-*` block at the end)
- `src/lib/demo-deps.ts` (demo mode: a few featured and new items)
- Tests: `test/storefront.test.ts`, `test/rewards-store.test.ts`, `test/db/rewards-featured.test.ts` (new); the shop tests that rendered the old grid

## Decisions
1. **Old links redirect** (Next `redirect()`, 307) rather than rendering the category in place: one
   address per page, the toolbar submits to the category's own address, and Slack's `/prizes?…`
   links land on the real page. `legacyShopHref()` keeps every parameter the old page read (`q`,
   `group` on Gift cards, `min`, `max`, `stock`, `sort`, `view`); choices without a category go to
   All rewards; nothing to keep (or only values the old page ignored) = the home. The tests that
   rendered the old grid were moved to the page the link now lands on, with the new hrefs.
2. **Two more pages than the five categories:** `/rewards/all` (All rewards: the home's search lands
   there, and old filter links without a category) and `/rewards/featured` (the Featured and new
   row's See all). New gift cards' See all is Gift cards sorted **Newest first** (`?sort=newest`, a
   new sort after the existing five; `?sort=featured` is still the admins' drag order).
3. **Categories are static folders** beside `/rewards/[id]` (Next can't have two dynamic segments
   there; static ones win). A slug is letters and hyphens, never a UUID. `SupabaseStore.getPrize()`
   now answers null for a non-UUID id instead of sending it to Postgres (which errored), so an
   unknown `/rewards/<word>` is a 404, not a 500. Demo ids (`premium-…`, `mem-…`) are untouched.
4. **`Prize.isFeatured` lives on `Prize`** in `types.ts` (two lines at the end of the interface, far
   from the kudos types / templates the parallel build edits): both stores, `MemoryStore` and the
   admin page all read it, and a separate type would have needed casts or wider store signatures
   (more shared lines touched). Everything else new is in `src/lib/shop/storefront.ts`.
5. **The toggle reuses `setPrizeFlagsAction`** (`feature` / `unfeature`, `assertAdmin()`, the admin's
   RLS store, the same revalidation plus every store page). Shown on the Admin > Prizes list and on
   a prize's page, not for archived rewards (archiving keeps the flag; it shows again only once the
   reward is back in the shop).
6. **New**: `created_at` within 30 days (strictly newer than 30 × 24 h ago). Gift cards go by their
   brand's first card (case and spaces ignored); a gift card without a brand, and every other type,
   by its own date. New gift cards = what the Gift cards page shows (so a custom prize filed there
   counts) that's new, newest first.
   The brand's first card is the first one **in the shop**: a member's session can't read archived,
   unpublished or stock-hidden cards (RLS), so if a brand's older card was archived or hidden (for
   example the sync retired its Tremendous product) a newer card of that brand shows as New. Counting
   those too would need a privileged read on member pages (the service role) or a new database
   function, more than this build's one-column migration; declined in review round 1 (Codex F1,
   Opus F3) and noted in the README.
7. **The home's rows**: 4 cards each; New gift cards first, then Featured and new without what the
   first row shows, so a reward never appears twice on the home. One line on a wide page, 3 when
   the page fits 3 columns (the 4th is `display: none`, so it isn't focusable), 2 × 2 on a phone:
   no horizontal scrolling, no JavaScript.
8. **Badges**: Featured and New join the category tag top left; the category tag only on pages that
   mix categories (home's Featured and new, All rewards, Featured and new), not on a category's own
   page or New gift cards. Example (top right), Sale (bottom left) and `SalePrice` are unchanged.
9. **Pictures**: a card's photo keeps its own alt text (the admins' description); tile pictures are
   decorative (`alt=""`, the tile names its category). Tiles show the first photo of up to four of
   the category's rewards (featured first): a 2 × 2 mosaic with four, one picture with fewer, our
   own line art with none. `<img>` stays (no `next/image`).
10. **Balance**: "Your balance" + "1,250 points · $125.00" (`dollarsFor()` / `formatUsd()`); without a
    point value just the points. The old "N points to spend" chip is gone (a test now checks the
    new line).
11. **Empty categories**: members never get a tile; admins get one marked Empty that still opens the
    (empty) page, which says "Nothing here yet" with a link to All rewards.
12. **Deploy order**: the code reads `select *` and treats a missing column as not featured, so the
    code can go first (Feature fails with a message until the file runs) and the file can go first
    (old code ignores the column).
13. **Demo mode** features two rewards and adds five fake gift cards (fake brands, inline SVG cards
    we drew) dated this month, so the rows have something to show. Seed SQL unchanged.
14. **Screenshots**: `next dev` demo mode, headless Chrome, 1440 px and 390 px, light and dark. The
    admin's Empty tile isn't in a screenshot (every demo category has items); tests cover it.
15. **Commits** use the repo's author (`AutumnAvi`) through `git -c`; no git config was changed.
