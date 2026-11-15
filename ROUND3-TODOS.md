# Round 3 polish: home balance, analytics ranges + chart, Tremendous catalog picker, "Mark redeemed": progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Brief: `/workspace/kudos/round3-brief.md`. Branch `feat/kudos-round3-polish` off
`origin/feat/kudos-phase1` (`d501ecd`, PR #5 merged); the PR goes into `feat/kudos-phase1`, never `main`.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-round3-polish-wt` on `feat/kudos-round3-polish` at `d501ecd`; `vercel.json` `git.deploymentEnabled["feat/kudos-round3-polish"] = false` (checked in `test/docs.test.ts`); baseline `npm test` green (701); checklist added
- [ ] 2. Home page balance: capped feed with "Show more", side column that doesn't leave a big gap, single column on mobile
- [ ] 3. Admin Analytics: Last 4 weeks / 3 / 6 / 12 months (`?range=`; legacy `?weeks=` still works; CSV button + filename); readable "Kudos over time" chart
- [ ] 4. Tremendous catalog picker (GET /products, server-side key, cache + refresh, search, category filter, logos, sku amounts); raw product ID only under "Advanced"
- [ ] 5. "Mark redeemed" + "This needs to be done manually." for manual prizes; consistent status wording; gift cards stay automatic; apparel untouched
- [ ] 6. lint, typecheck, test, build green; README / CLAUDE.md updated; grep for secrets, "Matter", "Feedback Friday", "26 weeks"
- [ ] 7. Push; ONE PR into `feat/kudos-phase1`; CI green

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches.
