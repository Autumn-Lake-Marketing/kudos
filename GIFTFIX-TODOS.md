# Kudos: Slack `/kudos-prizes` fix + gift card editor (save bug, simpler UI): progress

Brief: `/workspace/kudos/giftfix-brief.md`. Branch `feat/kudos-giftfix` off
`origin/feat/kudos-phase1` @ `09a7cc1` (worktree `/workspace/kudos-app-feat-kudos-giftfix-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`09a7cc1` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-giftfix"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Slack: root cause confirmed (`redeemButtons()` sent "Redeem a reward" with `value: ""`; the same empty value was on "Redeem another reward" in `notify.ts`, so declined / cancelled DMs were refused too). Both buttons now carry no value (= nothing picked; `redeemButtonPrizeId()`), labels shortened without splitting an emoji. One guard, `src/lib/slack/blockkit.ts` (`assertValidBlocks()` / `guardMessage()` / `guardView()` / `slackJson()`), on every way out: slash replies, `response_action` views, `WebSlackClient` (chat.postMessage / chat.update / views.open / views.update / response_url) and `FakeSlackClient` (so every existing Slack test checks its payloads); throws in tests, logs paths only and sends a fixed copy elsewhere. Redeem modal: 0 prizes = "Nothing you can redeem in Slack right now." + shop link (no select, no submit); over 100 = first 100, a preselected one past them moved to the top. `test/slack/prizes-blockkit.test.ts` (member, admin, owner with 36–150 prizes; slash, `/kudos prizes`, the slow response_url path; every Redeem button; 0 / 1 / 150 prizes; the guard's limits and repair)
- [ ] 3. Gift card save bug: edit form always submits the chosen product; save falls back to the denominations' shared product; edit-then-save tests (incl. the 1800Flowers shape)
- [ ] 4. Simpler gift card editor (collapsed "Gift card: X · Change", fixed table only in Fixed mode, no Advanced / Budget rate / explainers, trimmed wording); screenshots desktop + mobile
- [ ] 5. Sanity pass on PR #13 features; every Block Kit builder through the guard
- [ ] 6. README / PR notes (migrations: none; manifest: no change); lint, typecheck, test, build green
- [ ] 7. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 8. Review stack (max 3 rounds, UI + bugfix, target 9/10)

## Decisions
- **`action_id` is checked for uniqueness within its block, not the whole view.** That is Slack's
  own rule, and the redeem modal uses `value` as the action id of each input block (block ids
  are unique across the view, as the brief asks).
- **"No prize picked" = no `value` on the button** (no sentinel). An old button with `value: ""`
  (never delivered, but harmless) also opens with nothing picked.

## Needs Avi
