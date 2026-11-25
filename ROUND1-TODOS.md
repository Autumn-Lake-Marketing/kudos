# Kudos round 1: premium gift shelf, kudos cards, Slack-first members, admin sidebar: progress

Brief: `/workspace/kudos/round1-brief.md`. Branch `feat/kudos-round1` off `origin/feat/kudos-phase1`
@ `6cdd343` (worktree `/workspace/kudos-app-feat-kudos-round1-wt`). ONE PR into `feat/kudos-phase1`,
never `main`. Nothing is deployed, merged or migrated live, the live Slack app is not edited, and no
real Slack, Supabase, Tremendous or store call is made (tests use the fakes). Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`6cdd343` = `origin/feat/kudos-phase1`, clean; baseline `npm test` 1,563 passed); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-round1"] = false` (checked in `test/docs.test.ts`)
- [x] 2. "10 points = $1": `rateRuleText()` in `src/lib/points/amounts.ts` (from `dollarsPerPoint`, in the rate's ten-thousandths so no float drift: 0.10 → "10 points = $1", 0.05 → "20 points = $1", 1 → "1 point = $1"; not whole → "1 point = $0.0333"; no value → null). Used by the super-give line ("… = $15.00 in gift cards (10 points = $1).", nothing chosen "10 points = $1 in gift cards."), `amountHint()` (web + Slack), Admin home / Points / Settings notes, README. Tests: `test/round1/rate-wording.test.ts` (helper + a sweep: no "each point is" / "point is worth" / "1 point = $0.10" left in src, test, README, manifest) and the updated super-give / custom-amount expectations
- [x] 3. Premium gift schema: **`20261125000100_kudos_premium_gifts.sql`**: prize type `premium_gift` / category `premium_gifts`, `prizes.sale_point_cost` + `sale_ends_at` (check: premium only, below the regular points) and `prizes.stock_hidden` (the four member shop policies now also need `not stock_hidden`); admin-only tables `prize_sourcing`, `prize_price_checks` (append-only trigger), `prize_price_reviews` (one pending per gift), `gift_orders` (order number, actual paid cents); `redemptions.tracking_number` / `tracking_carrier`; `settings.premium_markup` (1.07) + `price_review_threshold_pct` (10), guarded for super admins in `settings_giving_guard`; functions `kudos_points_for_cost()`, `kudos_record_price_check()`, `kudos_decide_price_review()`, `kudos_record_gift_order()`, `kudos_ship_gift()` (security definer, `search_path = ''`, row locks, service role only) and `kudos_request_redemption()` (same signature: premium gifts need an address and are priced at the active sale or regular points; stock-hidden refused). Store methods in `KudosStore`, `SupabaseStore`, `MemoryStore`. Tests: `test/db/premium-gifts.test.ts` (24, PGlite: RLS for member / anon / admin / super / owner, points rule, price checks, reviews, markup guard, checkout, order + ship, refunds, re-run), `test/round1/premium-store.test.ts` (MemoryStore parity); `rls.test.ts` (anon has no grant on the admin-only tables), `tables.ts`, and the "later migrations" pins in `roles` / `prize-order` / `super-give` tests now allow the round 1 files (each still checks the later files don't redefine its function)
- [ ] 4. Points rule (pure, tested against starter-shelf.json) + idempotent seed of the 30 gifts (§1)
- [ ] 5. Premium redemption, Order queue, shipped DM, Gift shelf admin page, price reviews (§1)
- [ ] 6. Direct gifts + Spend report (Matter savings, CSV) (§1)
- [ ] 7. Kudos types: table, Storage bucket, admin editor with live preview, ~10 seeded types, permission (§2)
- [ ] 8. Slack Type dropdown, card PNG route, image block + Give Kudos button + fallback, web feed card (§2)
- [ ] 9. Slack App Home: manifest + views.publish (member vs admin), Give Kudos to All (§3)
- [ ] 10. Member sidebar (Home, Rewards, Feedback) + admin left sidebar, role-filtered, phone drawer, redirects (§3–§4)
- [ ] 11. README + PR notes; lint, typecheck, test, build green; screenshots
- [ ] 12. Push; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 13. Review stack (max 5 rounds, schema / RLS-auth / money, target 9/10)

## Decisions
- **Names**: type `premium_gift`, category `premium_gifts`; admin-only tables `prize_sourcing`, `prize_price_checks`, `prize_price_reviews`, `gift_orders` (one table for the order details of premium gift requests and, in step 6, direct gifts, so it isn't called `redemption_orders`).
- **The old platform's price is `compare_coins`** ("old platform price" in the UI, "savings vs the old platform" in the report), not `matter_coins`: `test/docs.test.ts` keeps the other product's name out of every user-facing file (src, supabase, README, manifest), and weakening that check is off limits. The seed maps the shelf file's `matter_coins` into it.
- **Stock hide is a column the members can't see** (`prizes.stock_hidden`, set only by a price check: out of stock / discontinued → true, in stock → false, unknown → unchanged). The member shop policies filter it, so a hidden gift's row, options and photos are invisible to members; the stock status itself stays in `prize_sourcing`.
- **Price jumps**: a regular price (given, or the price seen off sale) that changes the computed points, or moves more than `price_review_threshold_pct` (10%), opens a pending review and changes nothing; a smaller move updates the regular cost only. A newer review supersedes a waiting one. Accepting sets `point_cost` (and ends a sale that would no longer be below it).
- **Order queue writes go through two functions** (`kudos_record_gift_order()` then `kudos_ship_gift()`), which call the existing `transition_redemption()` steps (approved → ordered spends once; ordered → shipped), so the status machine and the ledger rules are unchanged. Tracking (link, number, carrier) is on `redemptions` because the member sees it; order number and actual paid are admin-only in `gift_orders`.
- **No anon grant at all on the admin-only tables** (the brief: "no grant to anon"), so `rls.test.ts` now expects a permission error for them instead of zero rows.
- **Rate wording fallback**: a rate whose points-per-dollar isn't whole (e.g. $0.0333, $0.15, $2) keeps "1 point = $X" with the rate's own precision (`rateText()`); the Settings input still takes the dollar value of one point (0.10), labelled with "0.10 = 10 points = $1".

## Needs Avi
