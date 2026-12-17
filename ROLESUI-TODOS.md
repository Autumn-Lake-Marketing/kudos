# Kudos: max claim amount, drag-and-drop prize order, admins see only what they can do: progress

Brief: `/workspace/kudos/adminpolish2-brief.md`. Branch `feat/kudos-roles-ui` off
`origin/feat/kudos-phase1` @ `0ef72b0` (worktree `/workspace/kudos-app-feat-kudos-roles-ui-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`0ef72b0` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-roles-ui"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Max claim: `maxClaim()` in `src/lib/points/amounts.ts` (min(card max, floor(points × rate ÷ 100) cents), integer maths, so 275 points at $0.10 = $27.50; `short` with the points still needed below the card minimum; `null` with no point value), plus `maxClaimHint()` / `overMaxText()` / `shortOfMinText()` / `amountOverBalance()`. Slack redeem modal: hint "You can claim up to $27.50 (card range $5–$500).", the amount prefilled with that max; below the minimum no amount box, "You need N more points for this card." and Review refused on the Reward field; over the max an inline `response_action: errors` on the amount naming the max. Web: the same line on the prize page and checkout, the amount box `type="number"` with `min` / `max` (= the max claim), Review disabled below the minimum, and the server action re-checks (`amountOverBalance()`) before the store's own balance check. Fixed amounts unchanged. Tests: `src/lib/points/max-claim.test.ts` (Avi's case, rounding / odd rates / sub-cent rate, cents, card max lower than the balance, below the minimum, no rate), `test/slack/redeem-modal.test.ts`, `test/custom-amounts.test.ts`
- [x] 3. Prize order: migration `20261122000100_kudos_prize_order.sql` (backfills `prizes.sort_order` to 0..n-1 in today's order, archived last; `save_prize()`: no order sent = a new prize goes to the end, an edit keeps its place; `kudos_reorder_prizes(uuid[])`: security invoker under the admins-only RLS + an explicit `is_admin()` check, exactly the unarchived prizes each once or nothing changes, every prize row locked `for no key update`, archived ones renumbered after). `reorderPrizes()` in `MemoryStore` (mirrors it) and `SupabaseStore` (the admin's own store); `reorderPrizesAction(ids)` (`assertAdmin()` first). The prize form's "Order" box is gone (an old form's `sortOrder` is ignored; copies go to the end). `/kudos-prizes` lists in the admins' order (the "closest" hint still picks the cheapest); the shop and the redeem dropdown already used `listPrizes()` order. Tests: `test/db/prize-order.test.ts` (PGlite: backfill, admin / super admin, refusals, member / anon, save_prize order), `test/prize-order.test.ts` (store, action for owner / admin / member / signed out, shop, redeem dropdown, new / edit / copy), `test/slack/shop-notify.test.ts`
- [x] 4. Drag and drop on Admin > Prizes: `SortablePrizeList` (`src/components/admin/SortablePrizeList.tsx`, @dnd-kit/core 6.3.1 + sortable 10.0.0 + utilities 3.2.2, pinned): a 44px grip handle button per row ("Move <name>", the only drag starter, so links and buttons click as before), pointer, touch (short press on the handle, `touch-action: none` on the handle only) and keyboard (Space, arrows, Space; Escape cancels) with screen reader announcements and a one-line how-to; the new order shows at once, is saved on drop with the full list, "Saved" in a status line, and a refusal or network failure puts the list back with the reason. Archived prizes stay a plain list. Tests: `test/prize-order-ui.test.ts` (jsdom: handles, keyboard reorder saves the full order + Saved, refusal and network failure roll back, Escape), `test/prize-order.test.ts` (the page: handles in saved order, none on archived, Edit links kept, no Order box on the editor pages)
- [x] 5. Regular admins see only what they can do (UI only; `assertSuperAdmin()` / `is_super_admin_user()` untouched). People: no role picker, role legend, per-person role help line or "only super admins" note (badges, birthdays and start dates stay). Points: only Balances (no tab row; `?tab=give` / `?tab=who` show the balances; no Give points or Who can give panels at all). Settings: no Point giving card, no limit fields or read-only copy of them, no Prize requests (approval mode / low balance) card, no Reset allowances card (Slack channels, points on/off, point options, point value, leaderboard, request channel, providers and schedule stay). `GivingModeCard` / `ApprovalModeCard` are form-only now (`ONLY_SUPER_ADMINS_APPROVALS_TEXT` removed; `ONLY_SUPER_ADMINS_LIMITS_TEXT` stays as the server's refusal). Nav: unchanged (no admin page ends up empty). `/kudos-help` for an admin already had only the admin link; now tested. Tests: `test/roles-ui.test.ts` (admin sees none of the super-only controls or notes on People / Points (every tab) / Settings, keeps their own things, has every nav item, and the server still refuses the super-only actions; super admin and owner see every control), `test/slack/help-audience.test.ts`, and the old read-only expectations in `roles-and-mode` / `approval-modes` now expect nothing shown
- [x] 6. README ("Max claim, prize order and admin views for staging (Avi)", "### Prize order", how much you can claim, the admin view), `supabase/README.md`, CLAUDE.md conventions, `test/docs.test.ts`. **Migration: `20261122000100_kudos_prize_order.sql`. Slack manifest: no change. New env vars: none.** New dependencies: @dnd-kit/core 6.3.1, @dnd-kit/sortable 10.0.0, @dnd-kit/utilities 3.2.2 (pinned). Local: lint ✓, typecheck ✓, `npm test` ✓ (1,517 passed, 23 skipped: the multi-connection Postgres suite without `KUDOS_TEST_DATABASE_URL`), build ✓. Screenshots (desktop 1280 + phone 390) in `docs/screenshots/roles-ui/`: the Slack redeem modal mock (max prefilled, $100 refused inline, below the minimum), checkout "up to $27.50", Admin → Prizes drag handles, and People / Points / Settings as a regular admin vs a super admin; rendered from the real pages and view JSON against the fake data (no server, network or real Slack)
- [x] 7. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/15; CI `checks` green on `db0f612`
- [x] 8. Review stack (max 5 rounds, permissions, target 9/10): **passed in round 2** (Opus 9 · Codex 9 · Grok 9, all APPROVE; Gemini Neon skipped both rounds, Cursor Other Models 87%); verdict recorded with `review_pick.py`; table in the PR description. Stopped at ready-to-merge; never merged
  - Round 1 (`db0f612`): Opus 8 · Codex 8 · Grok 7 · Gemini Neon skipped (Cursor Other Models 87%). Fixed: Admin → Prizes rows went stale after Publish / Archive because the list only took new rows when the order changed; now only the order is kept locally and each row comes from the latest server render (Opus F1, Codex F1, Grok F1; regression test fails on the old code). A sign-in that isn't a teammate no longer sees "You need N more points" on checkout (Grok F2). `PRIZE_ORDER_CHANGED_TEXT` moved above `PointsRuleError`'s doc comment (Opus F3). Declined: Opus F2 (`type="number"` is what lets the box carry the brief's `max`; a typed "$" gets the format hint and the server re-checks), Opus F4 (two prizes added in the same instant can share a place; name / id still order them and the next drag renumbers). Checks: lint ✓ typecheck ✓ test ✓ (1,521)
  - Round 2 (`deabb6e`): Opus 9 · Codex 9 · Grok 9, all APPROVE; CI green on `deabb6e`. Declined: Grok F2 follow-up (nit: a sign-in that isn't a teammate can still type an amount and see the "more points" wording under the box; they can't redeem at all, Review stays disabled and the page says the sign-in isn't linked, and a change now would reopen review for wording only they see)

## Decisions
- **Slack can't hide Review while the Reward picker is showing** (a modal with an input block must
  have a submit button). Below the card's minimum the modal shows no amount box, says "You need N
  more points for this card.", and Review returns that as an inline error on the Reward field, so
  nothing can be reviewed or placed.
- **The web amount box is now `type="number"`** (step 0.01) so it can carry `min` / `max`; the
  typed text is still read with `parseAmount()` and the server re-checks everything.

- **`prizes.sort_order` already existed** (since `20261110000100`, set by hand with the prize
  form's "Order" box). The new migration doesn't add the column again; it backfills a unique order
  and adds the reorder function. The "Order" box is removed, since drag and drop replaces it.
- **The reorder runs as the admin (security invoker, RLS) like every other catalogue write**
  (publish, archive), not through the service role.
- **Archived prizes keep their relative order after the active ones**, so a restored prize comes
  back at the end of the list.

- **"Who can give" on Admin > Points is hidden from regular admins as a whole.** Everything on it
  is per-person giving (switches, limits, Reset now) that only super admins change; the Balances
  table still shows each person's "Given (this period)".
- **The role legend and per-person role help on People are hidden from regular admins** (they
  explain the role picker, and the super admin line lists super-only actions). The Admin / Super
  admin badges stay: they say who is who, they don't change anything.
- **No admin nav item is hidden**: for a regular admin every page still has content (Points has
  the balances, Settings has the channels and points settings). Test mode stays (admins use it).
- **The points settings form stays for regular admins** without the limit fields (points on/off,
  point options, point value, leaderboard, request channel are admin settings today); the server
  keeps refusing a changed limit from them.

## Needs Avi
- Run `20261122000100_kudos_prize_order.sql` on staging **before** merging (README: database
  first). With the new code on the old database, dragging on Admin → Prizes says it couldn't save,
  and saving a prize's edit form moves that prize to the top of the list (the old `save_prize()`
  treats "no order" as 0).
- Nothing else blocking. Try it on staging after merge (README: "Max claim, prize order and admin
  views for staging (Avi)").
