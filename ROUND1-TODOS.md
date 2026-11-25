# Kudos round 1: premium gift shelf, kudos cards, Slack-first members, admin sidebar: progress

Brief: `/workspace/kudos/round1-brief.md`. Branch `feat/kudos-round1` off `origin/feat/kudos-phase1`
@ `6cdd343` (worktree `/workspace/kudos-app-feat-kudos-round1-wt`). ONE PR into `feat/kudos-phase1`,
never `main`. Nothing is deployed, merged or migrated live, the live Slack app is not edited, and no
real Slack, Supabase, Tremendous or store call is made (tests use the fakes). Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`6cdd343` = `origin/feat/kudos-phase1`, clean; baseline `npm test` 1,563 passed); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-round1"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. "10 points = $1" rate helper and wording sweep (web, Slack, README, tests) (§5)
- [ ] 3. Premium gift schema migrations, store methods (Supabase + MemoryStore), RLS + function tests in test/db (§1)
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

## Needs Avi
