# Kudos: max claim amount, drag-and-drop prize order, admins see only what they can do: progress

Brief: `/workspace/kudos/adminpolish2-brief.md`. Branch `feat/kudos-roles-ui` off
`origin/feat/kudos-phase1` @ `0ef72b0` (worktree `/workspace/kudos-app-feat-kudos-roles-ui-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`0ef72b0` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-roles-ui"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Max claim: `maxClaim()` in `src/lib/points/amounts.ts` (min(card max, floor(points × rate ÷ 100) cents), integer maths, so 275 points at $0.10 = $27.50; `short` with the points still needed below the card minimum; `null` with no point value), plus `maxClaimHint()` / `overMaxText()` / `shortOfMinText()` / `amountOverBalance()`. Slack redeem modal: hint "You can claim up to $27.50 (card range $5–$500).", the amount prefilled with that max; below the minimum no amount box, "You need N more points for this card." and Review refused on the Reward field; over the max an inline `response_action: errors` on the amount naming the max. Web: the same line on the prize page and checkout, the amount box `type="number"` with `min` / `max` (= the max claim), Review disabled below the minimum, and the server action re-checks (`amountOverBalance()`) before the store's own balance check. Fixed amounts unchanged. Tests: `src/lib/points/max-claim.test.ts` (Avi's case, rounding / odd rates / sub-cent rate, cents, card max lower than the balance, below the minimum, no rate), `test/slack/redeem-modal.test.ts`, `test/custom-amounts.test.ts`
- [ ] 3. `sort_order` migration + store changes + admin-only reorder action + tests; shop, `/kudos-prizes` and the Slack dropdown follow the order (brief §2)
- [ ] 4. Drag-and-drop UI on Admin > Prizes (handle, keyboard, touch, Saved / rollback) (brief §2)
- [ ] 5. Hide super-only controls and notices for regular admins (People, Points, Settings, nav, admin `/kudos-help`); role rendering tests for both roles (brief §3)
- [ ] 6. README / PR notes; lint, typecheck, test, build green; screenshots desktop + mobile
- [ ] 7. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 8. Review stack (max 5 rounds, permissions, target 9/10)

## Decisions
- **Slack can't hide Review while the Reward picker is showing** (a modal with an input block must
  have a submit button). Below the card's minimum the modal shows no amount box, says "You need N
  more points for this card.", and Review returns that as an inline error on the Reward field, so
  nothing can be reviewed or placed.
- **The web amount box is now `type="number"`** (step 0.01) so it can carry `min` / `max`; the
  typed text is still read with `parseAmount()` and the server re-checks everything.

## Needs Avi
