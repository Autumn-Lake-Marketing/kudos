# Kudos: super admins give any number of points, with the gift card value shown: progress

Brief: `/workspace/kudos/supergive-brief.md`. Branch `feat/kudos-super-give` off
`origin/feat/kudos-phase1` @ `0c6a9f2` (worktree `/workspace/kudos-app-feat-kudos-super-give-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`0c6a9f2` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-super-give"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Any amount for super admins (typed field, limits, inline errors, server-side check, `/kudos` text)
- [ ] 3. Gift card dollar line (rate line, live `views.update`, dollar labels on presets)
- [ ] 4. Docs, checks green, modal mock screenshots
- [ ] 5. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 6. Review stack (max 5 rounds, target 9/10)

## Decisions

## Needs Avi
