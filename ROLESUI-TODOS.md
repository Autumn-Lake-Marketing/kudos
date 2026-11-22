# Kudos: max claim amount, drag-and-drop prize order, admins see only what they can do: progress

Brief: `/workspace/kudos/adminpolish2-brief.md`. Branch `feat/kudos-roles-ui` off
`origin/feat/kudos-phase1` @ `0ef72b0` (worktree `/workspace/kudos-app-feat-kudos-roles-ui-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`0ef72b0` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-roles-ui"] = false` (checked in `test/docs.test.ts`)
- [ ] 2. Max claim helper + tests; Slack redeem modal hint / prefill / field error; web checkout line + server re-check (brief §1)
- [ ] 3. `sort_order` migration + store changes + admin-only reorder action + tests; shop, `/kudos-prizes` and the Slack dropdown follow the order (brief §2)
- [ ] 4. Drag-and-drop UI on Admin > Prizes (handle, keyboard, touch, Saved / rollback) (brief §2)
- [ ] 5. Hide super-only controls and notices for regular admins (People, Points, Settings, nav, admin `/kudos-help`); role rendering tests for both roles (brief §3)
- [ ] 6. README / PR notes; lint, typecheck, test, build green; screenshots desktop + mobile
- [ ] 7. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 8. Review stack (max 5 rounds, permissions, target 9/10)

## Decisions

## Needs Avi
