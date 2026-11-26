# Kudos: the full Tremendous gift card catalog in Rewards: progress

Brief: `/workspace/kudos/tremendous-catalog-brief.md`. Branch `feat/kudos-tremendous-catalog` off
`origin/feat/kudos-phase1` @ `a0a568f` (worktree `/workspace/kudos-app-feat-kudos-tremendous-catalog-wt`).
ONE PR into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live, and no
real Tremendous, Supabase or Slack call is made (tests use `test/fake-tremendous.ts` as `fetchImpl`).
Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`a0a568f` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-tremendous-catalog"] = false` (checked in `test/docs.test.ts`)
- [x] 2. `syncTremendousCatalog()` in `src/lib/fulfillment/tremendous/sync.ts` (loads the catalogue fresh, refuses to write when off / unconfigured / an error / a stale cached copy / no gift cards; applies the plan) and the pure planner `planCatalogSync()` in `sync-plan.ts`; `CatalogProduct.countries`; `Prize.giftCardGroup`
- [x] 3. Store methods for the sync's writes (matched by `tremendous_product_id` in the planner): `KudosStore.updateCatalogGiftCard()` (one conditional update: `type = 'gift_card'`, not archived, and `amount_mode = 'any'` for a range; never `is_published`, points or order; the catalogue picture by URL replaced in place, never an uploaded photo) and `setCatalogGiftCardsHidden()` (`stock_hidden`, unarchived gift cards only, chunks of 100), in `SupabaseStore` and `MemoryStore` (which now refuses a new prize with an id in use, like the primary key). Additive migration **`20261126000100_kudos_gift_card_catalog.sql`**: `prizes.gift_card_group` (nullable, gift cards only, `^[a-z0-9_]{1,60}$`). Tests: `test/catalog-sync-store.test.ts`, `test/db/gift-card-catalog.test.ts` (PGlite); the "later migrations" pins in `prize-order` / `roles` / `super-give` / `docs` tests now allow the 20261126 file (each still checks it doesn't redefine its function)
- [ ] 4. Unit tests for the sync rules (a–e) with a fake catalog
- [ ] 5. Cron route `/api/cron/tremendous-catalog` + daily `vercel.json` schedule; tests: no / wrong secret refused, right secret runs
- [ ] 6. Super admin "Sync all gift cards" action + button on Admin > Rewards (Overview) with counts; tests: non-super refused
- [ ] 7. Rewards: gift card subcategory filter, gift cards A–Z, premium gifts not buried; member GET test
- [ ] 8. README + PR notes; lint, typecheck, test, build green
- [ ] 9. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 10. Review stack (max 5 rounds, target 9/10)

## Decisions
- No TodoWrite tool in this harness: this file is the checklist.
- **One additive column, `prizes.gift_card_group`.** The Rewards subcategory filter needs the Tremendous subcategory on the prize row; reading the catalogue on every member page load would make the shop depend on (and wait for) Tremendous. Nullable, gift cards only, written only by the sync (service role). Nothing else in the schema changes: new cards go through `save_prize()`, the gone-product switch is the existing `stock_hidden` (the member policies already hide those rows, amounts and pictures).
- **Updates don't go through `save_prize()`.** `save_prize()` always writes `is_published` from the plan, so a sync update racing an admin's Unpublish could re-publish the card. The sync's update is one conditional `update … where type = 'gift_card' and not is_archived` that never names `is_published`, points or order, so an Unpublish or Archive at the same moment always wins. Inserts do use `save_prize()`.
- **A new card's id comes from its product** (`catalogPrizeId()`: a UUID from a hash of the product id), so a cron run and a button press at the same moment can't add the same card twice: the second insert hits the primary key and counts as unchanged.
- **Names**: the same as the admin picker fills in (`prizeDefaults()`): brand without an "eGift" / "gift card" suffix, name "<product> gift card" unless the product name already says gift / card ("adidas US" → "adidas US gift card", but no "eGift gift card"). So cards added by hand from the picker match and aren't renamed.
- **The admin's range is kept** ("keep the existing per-card range editing"): an any-amount range is reset to the product's widest band only when Tremendous no longer sells every amount in it. Fixed amounts and their points are never changed on an existing card.
- **Matched cards**: a gift card prize matches the product `savedGiftCardProduct()` names (the any-amount product, or the product all its amounts share). A card with a different product per amount (legacy) is never updated or hidden, and none of its products is added again. An archived card's product is never added again (archiving is the admin's "remove").
- **Pictures**: the sync only manages a card's own catalogue picture: it adds one when there's none, or replaces a single picture by URL. Uploaded photos or several pictures are the admin's and stay.
- **"Missing from Tremendous"** = not in the US-dollar catalogue at all. A product that's still listed but filtered out for new cards (e.g. no longer US) is not hidden.
- **No gift cards in the answer = an error**, not "everything is gone": nothing is written (so an empty or broken sandbox answer can't hide every card). A refresh that failed and fell back to the hour-old cached catalogue is also refused.
