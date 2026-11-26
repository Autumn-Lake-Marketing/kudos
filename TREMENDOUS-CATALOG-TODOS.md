# Kudos: the full Tremendous gift card catalog in Rewards: progress

Brief: `/workspace/kudos/tremendous-catalog-brief.md`. Branch `feat/kudos-tremendous-catalog` off
`origin/feat/kudos-phase1` @ `a0a568f` (worktree `/workspace/kudos-app-feat-kudos-tremendous-catalog-wt`).
ONE PR into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live, and no
real Tremendous, Supabase or Slack call is made (tests use `test/fake-tremendous.ts` as `fetchImpl`).
Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`a0a568f` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-tremendous-catalog"] = false` (checked in `test/docs.test.ts`)
- [x] 2. `syncTremendousCatalog()` in `src/lib/fulfillment/tremendous/sync.ts` (loads the catalogue fresh, refuses to write when off / unconfigured / an error / a stale cached copy / no gift cards; applies the plan) and the pure planner `planCatalogSync()` in `sync-plan.ts`; `CatalogProduct.countries`; `Prize.giftCardGroup`
- [ ] 3. Store methods for the sync's writes (matched by `tremendous_product_id`)
- [ ] 4. Unit tests for the sync rules (a–e) with a fake catalog
- [ ] 5. Cron route `/api/cron/tremendous-catalog` + daily `vercel.json` schedule; tests: no / wrong secret refused, right secret runs
- [ ] 6. Super admin "Sync all gift cards" action + button on Admin > Rewards (Overview) with counts; tests: non-super refused
- [ ] 7. Rewards: gift card subcategory filter, gift cards A–Z, premium gifts not buried; member GET test
- [ ] 8. README + PR notes; lint, typecheck, test, build green
- [ ] 9. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 10. Review stack (max 5 rounds, target 9/10)

## Decisions
- No TodoWrite tool in this harness: this file is the checklist.
