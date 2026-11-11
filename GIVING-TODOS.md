# Giving controls, gift-card auto-delivery and admin polish: progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Each step is checked off only after its Check (from the giving brief) passes.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-giving-controls-wt` on `feat/kudos-giving-controls`, based on `83add6b` (`origin/feat/kudos-phase1`, Tremendous merged); read the fulfilment code, points math, settings, both stores, PointsCards, the Slack give flow (slash command + modal, there's no web composer), and the admin points / settings / redemptions pages; baseline `npm test` green (517); `vercel.json` `git.deploymentEnabled["feat/kudos-giving-controls"] = false` (and `test/docs.test.ts` checks it); checklist added
- [ ] 2. Repo-only migration (never applied live): giving defaults in `settings`, per-person `people_giving_settings` (RLS), gift-card approval mode, DB-side allowance check uses the effective per-person amount + period and refuses points from someone with giving OFF
- [ ] 3. Allowance logic: weekly / biweekly / monthly / quarterly / manual windows, overrides, giving OFF refuses points, manual reset; MemoryStore mirrors the database
- [ ] 4. UI: Admin > Settings defaults + approval mode, per-person controls on Admin > Points, member home / Slack hide the allowance and points picker for people with giving OFF, reset text uses the real period
- [ ] 5. Redemptions: "Approve" / "Decline (return points)"; Tremendous gift cards go to delivered once the link is DMed; optional auto-approve for gift cards
- [ ] 6. Bug fix: "Working…" stuck on Admin > Points; invalid `pattern` for the `v` regex flag
- [ ] 7. lint, typecheck, test, build green; README / `.env.example`; push; one PR into `feat/kudos-phase1`; CI green

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the Phase 2 and
  Tremendous branches: the code needs its migration applied first. Preview deploys aren't part of
  this work.
