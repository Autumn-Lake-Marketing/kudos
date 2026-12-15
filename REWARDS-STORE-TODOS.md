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
- [ ] 7. Tests for the pages; existing shop tests moved to the new pages deliberately (never weakened); lint, typecheck, test, build, `test:built`
- [ ] 8. `vercel.json`; push; ONE PR into `feat/kudos-phase1` with screenshots; CI green; self-review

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
(filled in as they're made)
