# Phase 2 progress (points and prizes)

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Each step is checked off only after its Check (from the Phase 2 brief) passes.

- [x] 1. Worktree and orientation: on `feat/kudos-phase2`, based on `19b65d2` (`origin/feat/kudos-phase1`); CLAUDE.md has the Phase 2 rules
- [ ] 2. Repo-only migrations: ledger, prizes, denominations, variants, images, redemptions, settings, Storage, transactional functions, RLS
- [ ] 3. Seed: example catalogue, fake ledger, one redemption per status
- [ ] 4. Domain types and pure allowance / balance / estimate math + tests
- [ ] 5. Give kudos with optional per-recipient points (`+25`, modal picker); points-off path
- [ ] 6. Slack `/kudos balance` and `/kudos prizes`; status DMs; admin notify on new requests
- [ ] 7. Employee shop: grid, categories, filters, detail, checkout + address, history, leaderboard
- [ ] 8. Admin: add-prize wizard + uploads, duplicate/archive, fulfillment queue, adjustments, budget/rate, CSV, analytics, recap top earners
- [ ] 9. FulfillmentProvider + manual provider; dark stubs for Tremendous and Printful; README
- [ ] 10. lint, typecheck, test, build green; docs; no secrets or other-product copy
- [ ] 11. Push; open one PR into `feat/kudos-phase1`; checks green

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

## Check log

- Step 1: `git worktree list` → `/workspace/kudos-app-feat-kudos-phase2-wt 19b65d2 [feat/kudos-phase2]`;
  `git log -1 --oneline` → `19b65d2 Add env-gated staging open access (no Google login)`.
