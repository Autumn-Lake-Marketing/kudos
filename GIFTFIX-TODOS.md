# Kudos: Slack `/kudos-prizes` fix + gift card editor (save bug, simpler UI): progress

Brief: `/workspace/kudos/giftfix-brief.md`. Branch `feat/kudos-giftfix` off
`origin/feat/kudos-phase1` @ `09a7cc1` (worktree `/workspace/kudos-app-feat-kudos-giftfix-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`09a7cc1` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-giftfix"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Slack: no empty button value, shared Block Kit guard, 0-option redeem modal guarded; `test/slack/prizes-blockkit.test.ts` (member + admin, 30+ prizes)
- [ ] 3. Gift card save bug: edit form always submits the chosen product; save falls back to the denominations' shared product; edit-then-save tests (incl. the 1800Flowers shape)
- [ ] 4. Simpler gift card editor (collapsed "Gift card: X · Change", fixed table only in Fixed mode, no Advanced / Budget rate / explainers, trimmed wording); screenshots desktop + mobile
- [ ] 5. Sanity pass on PR #13 features; every Block Kit builder through the guard
- [ ] 6. README / PR notes (migrations: none; manifest: no change); lint, typecheck, test, build green
- [ ] 7. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 8. Review stack (max 3 rounds, UI + bugfix, target 9/10)

## Decisions

## Needs Avi
