# Kudos: finishing the Rewards store: progress

Branch `feat/store-finish` off `origin/feat/kudos-phase1` @ `1bb15f5` (after PR #40). ONE PR into
`feat/kudos-phase1`, never `main`, and not merged from here. Migrations are repo files only; no deploys,
live database or Slack calls. Ticked after every step.

Why (Avi, Dec 30, 2026): "when you go on it, have a few brand options at the top. You could also just
scroll down and see all the items. Easy pills to sort by different things, by price or something else, and
also by brands." Every product in its own same-size boxed card, like a regular store.

## Steps
- [x] 1. Read the brief, the checklist, the catalog summary and the current store code; this plan
- [x] 2. Featured brands row at the top of `/rewards`
- [x] 3. One grid of every visible reward below it; the category tiles become compact links
- [x] 4. One pill bar: sort, type (with Gift cards), brand (with More brands), points, stock, group by brand
- [x] 5. Every choice in the URL on `/rewards`; old links, category pages and `/prizes` keep working
- [x] 6. Phone (390 and 360 px), light and dark, focus and `aria-current`
- [x] 7. Photos in `public/prize-photos`, the 94-gift `starter-shelf.json`, the generator and the demo
- [x] 8. Migration: 46 new published gifts, with verified backup links
- [x] 9. Migration: the 18 drafts checked and published
- [x] 10. Migration: the first 30 gifts (21 backup links, 4 new prices, 2 hidden for stock)
- [x] 11. Migration safety: fresh, previous state, run twice, admin edits kept
- [x] 12. Bundled photos everywhere a prize picture shows; Import photos with bundled photos
- [x] 13. Unit, data and browser tests
- [x] 14. Lint, typecheck, tests, build; push; one PR
- [x] 15. Screenshots and the checklist in the PR
- [x] 16. CI green (127 browser tests on the reviewed commit; the last commit only adds pictures)
- [x] 17. Review stack: round 1 Fable 9, Codex 8.5, Grok 8.5 (findings fixed); round 2 Fable 9.5, Codex 9.3, Grok 9.5: passed
- [x] 18. Stop without merging; report

## Decisions
1. **Order: deploy, then the three migrations.** The code needs nothing from them, and they point at photos the
   deploy carries. The other way round only shows broken pictures until the deploy is live.
2. **No "Most redeemed" sort.** Members can't read each other's requests and nothing counts them for the store.
3. **Gift cards are a Type** (`?product_type=gift_cards`), because `?category=` links already mean the category page.
4. **Size questions** on the five gifts that come in sizes: without one nobody would know which size to buy.
   Only sizes the store had on Dec 30; admins change them on the prize page. The answer shows in the Order
   queue. A direct gift asks nothing, so these aren't offered there.
5. **14 of the 46 new gifts have no backup link**: no second store's page could be loaded and matched. None invented.
6. **Import photos** skips any gift with a real photo (uploaded, linked or bundled) unless Replace is ticked.
7. The home's two short rows (New gift cards, Featured and new) went: the grid has everything, and Featured
   and new keeps its page.
