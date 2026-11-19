# Kudos: Slack approvals, custom gift card amounts, approval modes, cancel, low-balance alert: progress

Brief: `/workspace/kudos/slackapprove-brief.md`. Branch `feat/kudos-slack-approve` off
`origin/feat/kudos-phase1` @ `44960aa` (worktree `/workspace/kudos-app-feat-kudos-slack-approve-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`44960aa` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-slack-approve"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Migrations (`20261119000100_kudos_slack_approvals`, `…0200_kudos_cancel_redemption`, `…0300_kudos_custom_amounts`, `…0400_kudos_approval_modes`, `…0500_kudos_low_balance`) + store methods (`actOnRedemption`, `cancelRedemption` / `cancelRedemptionFor`, `saveAdminMessage` / `listAdminMessages`, `checkLowBalance`, amount + answers on `placeRedemption`) in `MemoryStore` and `SupabaseStore`; `test/db/slack-approvals.test.ts` (PGlite) and `test/db-pg/slack-approvals.test.ts` (concurrent clicks, cancel vs approve, double checkout, low balance; run against a local Postgres 17)
- [x] 3. Slack admin DM with Approve / Decline (return points, with a confirm), fan-out to every redemption admin (`listRedemptionAdmins()`: owners, admins, super admins in Slack; not members, guests or an admin without an email) plus the fulfillment channel when set; every message tracked and redrawn with `chat.update` ("Approved by @X · <!date>", buttons gone; Mark redeemed for hand-over prizes); clicks acked at once and handled in `defer()`, clicker checked (`redemptionAdminBySlackId()`) before any write, decision through `kudos_act_on_redemption()` (second click: "Already approved by @X at …"); gift cards ordered via `fulfil()` + `deliverGiftCardLink()` when Tremendous is on; requester DMs ("We got your request" with Cancel, decline/cancel with Redeem another reward); web approve/decline goes through the same function and every web step redraws the Slack messages; `test/slack/approvals-flow.test.ts`
- [x] 4. Custom gift card amount: prize `amountMode` any / fixed (new gift cards default to any; an empty range takes the product's own min/max from the catalog, a narrower cap is kept, outside the product's range refused; the catalog picker sets the any-amount product); shop and prize pages say "Any amount from $5–$100 · from N points"; checkout types the amount with live cost and what's left, then a review step ("You'll spend N points, M left") before placing; the action and `kudos_request_redemption()` re-check range and 2 decimals and price it (tampered points ignored); Tremendous buys the typed amount (`value_cents` snapshot); `points_config()` now returns the point value; `test/custom-amounts.test.ts`
- [x] 5. Slack redeem modal (`src/lib/slack/redeem.ts`): `/kudos-prizes` keeps its list and adds Redeem buttons (one per listed prize + "Redeem a reward"); "Redeem another reward" on a declined / cancelled DM opens it too (`views.open` before Slack is answered); pick a prize (redrawn with `views.update`, hash kept) → typed amount with the range hint / listed amount / its questions → Review with inline errors (`response_action: errors`) → confirm view ("You'll spend N points, M left", one-time key) → Place request through the same `placeRedemption()` → "We got your request" + admins' DMs after; double submit = one request; out of stock and things that ship aren't offered; `test/slack/redeem-modal.test.ts`
- [x] 6. Approval modes: `settings.redemption_approval_mode` (manual / auto_notify / auto_silent; `approvalPlan()`): manual = Approve / Decline DMs; auto_notify = approved at once + an informational DM (no buttons); auto_silent = approved, no DM; gift cards auto-approve only while Tremendous is on (otherwise buttons + the reason); other prizes are approved and wait for Mark redeemed. Settings → Prize requests card (`ApprovalModeCard`), `saveRedemptionSettingsAction` (`assertSuperAdmin()`), read-only for admins; the database's `settings_giving_guard` refuses admins (db test); `test/approval-modes.test.ts`
- [x] 7. Manual prizes: audited stock (blank = unlimited, counts down on request, 0 = "Out of stock" in the shop, not offered in Slack or the modal, refused at checkout, back on decline and on cancel, once); redeem-time questions on custom prizes (admin form: up to 3, choices or free text, required / optional; asked at checkout and in the Slack modal; shown to admins in the DM, the queue and the request page, and to the requester). Requester cancel: "Cancel request" (with a confirm) on their own redemption page while it's requested (`cancelRedemptionAction` → `kudos_cancel_redemption()` under their session; demo / open-access use the `_for` variant with the person from the sign-in), and the Cancel button on "We got your request" in Slack (the DM turns into the cancelled one with Redeem another reward); every admin message updates to "Cancelled by the requester"; status `cancelled` in the tracker, badge, queue (Done) and lists; `test/cancel-and-stock.test.ts`
- [x] 8. Low balance alert: `settings.low_balance_threshold` (USD, empty = off; Settings → Prize requests, super admins) and `low_balance_alerted_at`; `checkLowBalance()` (`src/lib/redemptions/balance.ts`) reads the Tremendous balance after every gift card order (Slack approve, auto-approve, web Order / Check) and in the daily cron, and `kudos_low_balance_check()` decides under a lock: one DM to every redemption admin per drop below, nothing while below, re-armed once it's back at or above (a changed threshold re-arms too); never with Tremendous off or no threshold, an unreadable balance changes nothing; `test/low-balance.test.ts` (+ db and multi-connection tests)
- [x] 9. README (Approving in Slack, Redeeming in Slack, Any-amount gift cards, Approval modes, Low balance alert, cancel, questions/stock, and "Turning on Slack approvals … for staging (Avi)" with the five migrations in order), `supabase/README.md`, CLAUDE.md conventions, `test/docs.test.ts`. **Slack manifest: no change** (interactivity, `chat:write`, `im:write` already there; `chat.update` / `views.open` / `views.update` need nothing new). Local: lint ✓, typecheck ✓, `npm test` ✓ (1,429 passed with `KUDOS_TEST_DATABASE_URL` pointing at a throwaway local Postgres 17, so the multi-connection suites ran too), build ✓; diff scanned for secrets (none) and Matter wording (none beyond the brief's own button name)
  - Running code (the real handlers on the demo seed, `MemoryStore` + `FakeSlackClient`, no network): Maya's request DMs her ("We got your request…") and the admin and super admin ("New prize request from @Maya…"); three clicks at once (admin Approve, super admin Decline, Maya Approve) → approved once, ledger `[hold]`, Maya told "Only Kudos admins can do this.", the super admin "Already approved by @Daniel at …", both admin DMs redrawn "Approved by @Daniel · …"; `/kudos-prizes` has the Redeem buttons
- [x] 10. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/13; CI `checks` green on `0ad1b2d`
- [ ] 11. Review stack (max 5 rounds, permissions / redemptions, target 9/10); verdict recorded; stopped at ready-to-merge
  - Round 1 (`0ad1b2d`): Opus 8.5 · Codex 7 · Gemini Neon 7 · Grok 7. Fixed: a Decline drawn while it was waiting now always goes through `kudos_act_on_redemption()` (forms carry `from`; Codex F1, Neon F1), and a decline after approval isn't shown as the approver's; any-amount ranges must sit inside one band the product sells (`coveringBand()` / `rangeProblem()` / `fillRange()`; set-value cards refused; Opus F1, Codex F3, Neon F4, Grok F2); Enter in the amount box can't skip the review step (the box isn't named until review; Codex F4, Neon F3, Grok F1); the low-balance alert is re-armed when no DM got out, and not recorded without Slack (Codex F5, Neon F9, Grok F3); messages are redrawn when someone acts during the fan-out (Codex F2); the Slack cancel replaces the DM with `chat.update` (Neon F2); prize-specific block ids in the modal (Neon F6); the catalog picker knows any-amount cards (Neon F5); the point value shows 4 decimals (Grok F4); apparel's auto note, the confirm copy in automatic modes, the manual fallback when auto-approve fails, the 0400 guard (now only in 0500), the balance read only for admin messages, the badge type, "(returned)" for cancelled, the channel note (Opus N1–N4, Neon F7–F8, Grok F5–F6). Checks: lint ✓ typecheck ✓ test ✓ (1,438, with Postgres) build ✓
  - Round 2 (`d3d95fd`): Opus 9 · Codex 8.5 · Gemini Neon 9 · Grok 8 (CI green on `d3d95fd`). Fixed: "Already declined by …" no longer names the approver for a decline after approval (Opus F1, Codex F1, Neon F1); the low balance alert reads the admins before claiming, gives back only its own claim (ms timestamp, compare-and-clear) and in a `finally` (Codex F2–F3, Grok F1–F2); a set value never counts as an any-amount range (Grok F3) and the fallback message names the ranges it sells (Opus F3); a failed DM update after a cancel tells them it's cancelled (Opus F2, Grok F4); admin message redraws re-read before each update (Grok F5); the stale-click reply revalidates the request page (Neon F2); the modal redraw with nothing left shows a notice (Neon F3); the rate hint keeps the rate's decimals (Neon F4). Checks: lint ✓ typecheck ✓ test ✓ (1,439, with Postgres) build ✓
  - Round 3 (`7b75ddc`): Opus 9.5 · Codex 8.5 · Gemini Neon 9.5 · Grok 9 (CI green on `7b75ddc`). Fixed: `kudos_low_balance_check()` now returns the claim it wrote (`{result, alerted_at}`, jsonb; dropped and recreated in the same unapplied file), so the app never reads it separately (all four reviewers); an admin-message redraw re-reads after each `chat.update` and draws again if the request moved on meanwhile, so an older redraw finishing last can't leave an older state (Codex F2, delayed-update test); a single amount outside every range gets its own message (Opus F2, Neon F1). Checks: lint ✓ typecheck ✓ test ✓ (1,441, with Postgres) build ✓
  - Round 4 (`aec96e3`): Opus 9.5 · Codex 9 · Gemini Neon 9.5 · Grok 9.5, target met (CI green on `aec96e3`). Fixed anyway (one round left): a redraw keeps going until what's shown matches the request (cap 10, against a request that keeps changing; three-step overlap test; Codex F1); the decider is read for the state being drawn (Opus F1); the low balance claim uses `clock_timestamp()` (Opus F2). Checks: lint ✓ typecheck ✓ test ✓ (1,442, with Postgres) build ✓

## Decisions
- **Approval mode: migrated fully in code, old column kept in the database.** The app reads and
  writes only `settings.redemption_approval_mode`; `gift_card_approval` stays (unchanged, commented
  as replaced) so the app version that's live now keeps working until this one is deployed. When
  the new column is first added it takes the old value (`auto` → `auto_notify`); re-running the
  migration never overwrites a later choice.
- **`kudos_act_on_redemption()` takes two optional extras** (`p_actor_person_id`, `p_note`) after
  the brief's three: the person (so Slack can show "@X") and a decline note from the web. Who
  acted is saved in new `redemptions.decided_by` / `decided_by_person_id` columns.
- **`redemption_admin_messages` is protected by RLS alone** (like every other table here): RLS on,
  and its one policy (`using (false)`) matches nothing, so only the service role reads or writes it.
  The repo's RLS test requires a policy on every table, and a revoke would make anon reads error
  instead of returning nothing like every other table.
- **The checkout is one new function, `kudos_request_redemption()`** (fixed amounts, any amount,
  sizes and colours, questions, the one-time key), so web and Slack share it. The older
  `request_redemption()` / `request_redemption_once()` stay for the tests that re-apply older
  migrations; the app no longer calls them. It also refuses guests (as everywhere else), and
  cancelled requests don't count for the one-minute duplicate check.
- **Amount and currency are `value_cents` (existing) + a new `currency` column** (USD). The amount
  comes in as `p_amount numeric` (dollars), so three decimals are refused by the database itself.
- **Points for an amount = ceil(amount ÷ `dollars_per_point`)**, whole points rounded up (the point
  value on Settings, until now only a budget estimate, now also prices any-amount gift cards). A
  point value of 0 refuses any-amount requests with a clear message.
- **Redeem-time questions are a `questions` jsonb on the prize** (up to 3: label, choices, required),
  answers a jsonb on the redemption; the database checks them like the stock and the amount.
- **The point value reaches the shop through `points_config()`** (one more column, recreated like
  the roles migration did): members can't read the settings row, and the shop has to price
  "from N points" for any-amount gift cards.
- **Any-amount gift cards need a product** (picked from the catalog, or typed under Advanced);
  without one they can't be saved (the database refuses requests for them too). An empty range end
  takes the product's own minimum / maximum from the catalog; with the catalog unavailable the
  saved range is kept.
- **Web approve stays two steps for gift cards** (Approve, then "Order with Tremendous") as before;
  Slack's Approve orders straight away, as the brief says.
- **Apparel isn't redeemed in the Slack modal** (it needs a full shipping address and physical
  shipping is out of scope); the modal says the prize shop on the site has everything, including
  things that ship, and `/kudos-prizes` shows no Redeem button for them.
- **The Slack confirm view carries ids and typed values only** (prize, listed amount id, amount in
  cents, answers, a fresh one-time key); placing it re-reads the person from the verified user id,
  re-prices and re-checks everything in the database.
- **auto_silent sends no admin DM even for hand-over prizes**, as the brief says; they wait,
  approved, in Admin → Redemptions (Needs action) until someone marks them redeemed.
- **In an automatic mode the requester gets no "We got your request" DM**: it's approved at once,
  so they get the "approved" DM (or the gift card link) instead of two messages and a Cancel button
  that would only say it's too late.
- **The low balance check runs in the daily celebrations cron** (the only daily cron; no new
  `vercel.json` cron). A failed check is logged and never fails the celebrations.
- **"Redeem another reward" is the brief's own button name** (Avi's words in the brief), so it's
  kept; every sentence around it is our own wording.
