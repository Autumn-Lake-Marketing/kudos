# Kudos: finishing the Rewards store: progress

Branch `feat/store-finish` off `origin/feat/kudos-phase1` @ `1bb15f5` (after PR #40). ONE PR into
`feat/kudos-phase1`, never `main`, and not merged from here. Migrations are repo files only; no deploys,
live database or Slack calls. Ticked after every step.

Why (Avi, Dec 30, 2026): "when you go on it, have a few brand options at the top. You could also just
scroll down and see all the items. Easy pills to sort by different things, by price or something else, and
also by brands." Every product in its own same-size boxed card, like a regular store.

## Steps
- [x] 1. Read the brief, the checklist, the catalog summary and the current store code; this plan
- [ ] 2. Featured brands row at the top of `/rewards`
- [ ] 3. One grid of every visible reward below it; the category tiles become compact links
- [ ] 4. One pill bar: sort, type (with Gift cards), brand (with More brands), points, stock, group by brand
- [ ] 5. Every choice in the URL on `/rewards`; old links, category pages and `/prizes` keep working
- [ ] 6. Phone (390 and 360 px), light and dark, focus and `aria-current`
- [ ] 7. Photos in `public/prize-photos`, the 94-gift `starter-shelf.json`, the generator and the demo
- [ ] 8. Migration: 46 new published gifts, with verified backup links
- [ ] 9. Migration: the 18 drafts checked and published
- [ ] 10. Migration: the first 30 gifts (21 backup links, 4 new prices, 2 hidden for stock)
- [ ] 11. Migration safety: fresh, previous state, run twice, admin edits kept
- [ ] 12. Bundled photos everywhere a prize picture shows; Import photos with bundled photos
- [ ] 13. Unit, data and browser tests
- [ ] 14. Lint, typecheck, tests, build; push; one PR
- [ ] 15. Screenshots and the checklist in the PR
- [ ] 16. CI green on the head commit
- [ ] 17. Review stack
- [ ] 18. Stop without merging; report
