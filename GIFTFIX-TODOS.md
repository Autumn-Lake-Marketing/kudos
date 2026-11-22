# Kudos: Slack `/kudos-prizes` fix + gift card editor (save bug, simpler UI): progress

Brief: `/workspace/kudos/giftfix-brief.md`. Branch `feat/kudos-giftfix` off
`origin/feat/kudos-phase1` @ `09a7cc1` (worktree `/workspace/kudos-app-feat-kudos-giftfix-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`09a7cc1` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-giftfix"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Slack: root cause confirmed (`redeemButtons()` sent "Redeem a reward" with `value: ""`; the same empty value was on "Redeem another reward" in `notify.ts`, so declined / cancelled DMs were refused too). Both buttons now carry no value (= nothing picked; `redeemButtonPrizeId()`), labels shortened without splitting an emoji. One guard, `src/lib/slack/blockkit.ts` (`assertValidBlocks()` / `guardMessage()` / `guardView()` / `slackJson()`), on every way out: slash replies, `response_action` views, `WebSlackClient` (chat.postMessage / chat.update / views.open / views.update / response_url) and `FakeSlackClient` (so every existing Slack test checks its payloads); throws in tests, logs paths only and sends a fixed copy elsewhere. Redeem modal: 0 prizes = "Nothing you can redeem in Slack right now." + shop link (no select, no submit); over 100 = first 100, a preselected one past them moved to the top. `test/slack/prizes-blockkit.test.ts` (member, admin, owner with 36–150 prizes; slash, `/kudos prizes`, the slow response_url path; every Redeem button; 0 / 1 / 150 prizes; the guard's limits and repair)
- [x] 3. Gift card save bug: root cause confirmed (edit mode never sent the picked card; Advanced `anyProduct` defaulted to the prize's NULL product; `anyAmountRange()` fell back only to the prize's product). Now one chosen card (`GiftCardProvider`), pre-filled from `savedGiftCardProduct()` (any-amount product, else the one all active amounts share), always sent as `catalogProduct` in new and edit mode; Save falls back pick → saved prize product → amounts' shared product, fills an empty range from the catalog, and a saved amount sent without a product keeps its own (legacy mixed cards). Error copy "Choose a gift card first." Tests: `prize-form.test.ts` (a–d + helpers), `test/prize-save.test.ts` (the edit page's own fields posted back: untouched any-amount, the 1800Flowers shape → any with `R9A68O19ERNZ` and $10–$100, a form without the hidden field, changed card, any → fixed, legacy mixed, every demo gift card untouched)
- [x] 4. Simpler gift card editor: one line "[logo] Gift card: X ($10–$100) · Change" at the top of Details (Change is a real button with `aria-expanded` / `aria-controls`, focus moves into the search; choosing closes it and focuses Change); a new gift card starts with the list open; Any amount ("They type it.") / Fixed amounts ("You list them.") switch without a reload, the fixed table only in Fixed, "Lowest ($)" / "Highest ($)" only in Any with the card's limits as placeholders; a live points suggestion and "Not sold by this card" per row; removed the Budget rate line, both explainer paragraphs, Advanced, the any-amount product field, the product column / "Not linked" and the separate catalog card; trimmed Photos ("PNG or JPG, up to 2 MB."), Publish ("Show in shop", "Order"), questions, quick fill; no "Tremendous" in the editor (catalog notes in plain words). Screenshots (desktop + 390px) in `docs/screenshots/giftfix/`: before (base commit's components) and after: new (list → chosen), edit Any (no table), edit Fixed, Change open; rendered from the real components against the fake catalog, no server or network. Tests: `test/catalog-picker.test.ts` (chooser, toggle, focus, amounts), `test/tremendous-catalog.test.ts` (pages)
- [x] 5. Sanity pass on PR #13 features: the approvals, redeem modal, cancel (web + Slack), approval modes and low balance suites all run with the guard inside `FakeSlackClient`, so every payload they send is checked (all green). Found and fixed: the declined / cancelled DM's "Redeem another reward" had `value: ""` (Slack would refuse the whole DM, so those DMs never arrived), and an admin note or approval note over 3,000 characters made a section Slack refuses (now clipped). `test/slack/blockkit-builders.test.ts`: every builder (status DMs for each status with codes / links / cancel, the admins' message for each status × type, the low balance alert, redeem / notice / nothing / confirm modals, Redeem buttons, kudos card + DM, the kudos form before and after a template click) through `assertValidBlocks`; "Redeem another reward" from a declined DM opens the modal with nothing picked
- [x] 6. README ("Gift card editor and `/kudos-prizes` fix for staging (Avi)", the gift card list and Redeeming in Slack sections, the Block Kit guard), CLAUDE.md conventions (chooser, guard), `test/docs.test.ts`. **Migrations: none. Slack manifest: no change. New env vars: none.** Local: lint ✓, typecheck ✓, `npm test` ✓ (1,472 passed, 23 skipped: the multi-connection Postgres suite without `KUDOS_TEST_DATABASE_URL`), build ✓; diff scanned for secrets (none) and Matter wording (none)
- [x] 7. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/14 (root causes, before / after screenshots, test list, proof against the old code); CI `checks` green on `eefa64e`
- [ ] 8. Review stack (max 3 rounds, UI + bugfix, target 9/10)
  - Round 1 (`26ad8ff`): Opus 7 · Codex 7 · Grok 8 · Gemini Neon skipped (Cursor Other Models 87%). Fixed: a fixed-amount card now takes its card from its amounts and saves the chosen one at the prize level (no stale any-amount card that an untouched save would spread back; Opus F1, Codex F1); any amount keeps the saved amounts exactly as they are (the hidden table isn't parsed, re-pointed or checked, so a narrower card or a half-filled row can't block Save; Opus F2, Codex F2, Grok F1); a new gift card starts on fixed amounts when the gift card list is off (Opus F3); a long escaped note isn't cut inside `&amp;` (Opus F4); Lowest / Highest show the range Save filled in after the refresh (Grok F3). Declined: Grok F2 (a button with no `action_id` is valid Block Kit; Slack fills one in, so dropping a duplicate id is a safe repair). Checks: lint ✓ typecheck ✓ test ✓ (1,476)
  - Round 2 (`8bec2dd`): Opus 9 (APPROVE) · Codex 8 · Grok relaunched (the first launch never started) · Gemini Neon skipped (Cursor Other Models 87%). CI green on `8bec2dd`. Fixed: Refresh shows next to the "couldn't load" note when the gift card list fails, so it comes back without a reload (Codex F1); fixed amounts always clear the prize-level product, and CLAUDE.md states the save order per mode (Opus F1–F2)

## Decisions
- **Steps 3 and 4 are one code commit.** The fix (the edit form always sends the chosen card) is
  the new chooser; splitting them would leave a commit with two pickers. Screenshots follow.
- **The chooser sits at the top of Details**, in new and edit mode (one place): a new gift card
  starts there with the list open (it fills in the details below it), an existing one shows the
  one line. The old "Choose from catalog" card above the form is gone.
- **`setPrizeProductAction` (the old "Use this gift card" form) stays on the server, unrendered**,
  with its tests, so an editor page opened before the deploy still works; picking a card in the
  form now applies it to every amount on Save. `anyProduct` / `denom.N.product` are still read.
- **Refresh in the editor calls the action directly** (a nested `<form>` isn't allowed inside the
  prize form); a failed refresh says "Couldn't refresh the list. Try again later." (the vendor's
  own message stays on Settings).
- **Mixed legacy cards** (a different product on some amounts) show "Gift card: a different one
  for some amounts · Change"; saving untouched keeps each amount's product, choosing a card applies
  it to all.
- **`action_id` is checked for uniqueness within its block, not the whole view.** That is Slack's
  own rule, and the redeem modal uses `value` as the action id of each input block (block ids
  are unique across the view, as the brief asks).
- **"No prize picked" = no `value` on the button** (no sentinel). An old button with `value: ""`
  (never delivered, but harmless) also opens with nothing picked.

## Needs Avi
- Nothing blocking. Try it on staging after merge (README: "Gift card editor and `/kudos-prizes`
  fix for staging").
- With the gift card list off, any-amount gift cards can't be set up (they need a card from the
  list); new gift cards start on fixed amounts then. Turning the list on in Settings allows both.
