# Kudos: Slack approvals, custom gift card amounts, approval modes, cancel, low-balance alert: progress

Brief: `/workspace/kudos/slackapprove-brief.md`. Branch `feat/kudos-slack-approve` off
`origin/feat/kudos-phase1` @ `44960aa` (worktree `/workspace/kudos-app-feat-kudos-slack-approve-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`44960aa` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-slack-approve"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Migrations + store methods (admin messages, act/cancel functions, amount, approval mode, cancelled status, low-balance state); db tests
- [ ] 3. Slack admin DM with Approve / Decline, admin fan-out by role, row-locked action, message updates, requester DMs; tests
- [ ] 4. Custom gift card amount (web checkout + server validation + Tremendous amount); tests
- [ ] 5. Slack redeem modal from `/kudos-prizes` and "Redeem another reward"; tests
- [ ] 6. Approval modes setting (super admin / owner only); tests
- [ ] 7. Manual-prize stock / question gaps; requester cancel (web + Slack); tests
- [ ] 8. Low-balance alert once per crossing; tests
- [ ] 9. README + PR notes (migrations to apply, manifest change yes/no); lint, typecheck, test, build green
- [ ] 10. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 11. Review stack (max 5 rounds, permissions / redemptions, target 9/10); verdict recorded; stopped at ready-to-merge

## Decisions
