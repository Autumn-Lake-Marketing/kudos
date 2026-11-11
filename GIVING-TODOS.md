# Giving controls, gift-card auto-delivery and admin polish: progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Each step is checked off only after its Check (from the giving brief) passes.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-giving-controls-wt` on `feat/kudos-giving-controls`, based on `83add6b` (`origin/feat/kudos-phase1`, Tremendous merged); read the fulfilment code, points math, settings, both stores, PointsCards, the Slack give flow (slash command + modal, there's no web composer), and the admin points / settings / redemptions pages; baseline `npm test` green (517); `vercel.json` `git.deploymentEnabled["feat/kudos-giving-controls"] = false` (and `test/docs.test.ts` checks it); checklist added
- [x] 2. Repo-only migration `20261111000200_giving_controls.sql` (not applied anywhere): `settings.giving_enabled_default` (true), `allowance_period` ('monthly'), `allowance_reset_at`, `gift_card_approval` ('manual'); the existing `monthly_allowance` (100) is the default amount; new `people_giving_settings` table (person_id PK/FK, can_give / allowance / reset_period null = default, manual_reset_at, timestamps) with RLS (admins manage, members read their own row only); `points_period_start()` / `points_period_phrase()` (service role); `create_kudos_with_points()` uses the effective amount + period + resets and refuses points from someone with giving off; `points_config()` also returns the giving defaults. Types, both stores and `src/lib/points/giving.ts` (window math) added. Check: `test/db/giving.test.ts` (runs twice with every row kept, static idempotency checks, defaults, RLS, every period, overrides, off, resets, and SQL = TypeScript window starts for ~400 instants × 4 time zones × 4 periods); all 541 tests green
- [x] 3. Allowance logic: `effectiveGiving()` (own value ?? default) and `allowanceWindow()` for weekly / biweekly / monthly / quarterly / manual in `src/lib/points/giving.ts`; `allowanceSummary()` takes the effective setting (a plain number still means monthly); `checkGive()` refuses points with giving off (`giving_off`) and names the period; `givingFor()` / `givingAllowance()` / `pointsSnapshot()` (no allowance when off) in `service.ts`; `prepareKudos()` sends someone with giving off a plain kudos instead of refusing it; `friendlyPointsError()` knows every period. `MemoryStore` mirrors `create_kudos_with_points()` (off, own amount and period, resets) and the table (`savePersonGiving`, `resetAllowances`). Check: `src/lib/points/giving.test.ts` (25: every period incl. time-zone edges and the biweekly epoch, overrides, off, person and company resets, no rollover, store mirror); all 566 tests and lint green
- [x] 4. UI. Admin > Settings → Points & prizes: "Giving points, for anyone without their own setting" (On/Off), default allowance, "Allowances reset" (5 periods), "Gift card requests" (Manual approval / Auto-approve gift cards, with a note when Tremendous is off), and a "Reset allowances now" card. Admin > Points → "Who can give points": one row per person with a Giving on checkbox, points per reset (placeholder = the default) and Resets (Default (Monthly) / …), Save per row, Reset now; amount and period hide while the box is unchecked (CSS `:has`, no JS); "x / y this week · resets Nov 15" only for people who are on; the balances table shows "Giving off" instead of used / allowance. Member home: no allowance card at all when giving is off (balance stays), label and reset text follow the period ("Left to give this week", "Resets on Nov 15", "Resets when an admin resets it"). Slack: `/kudos balance` drops the giving line when off; `/kudos @x +10` from someone off is sent without points with a polite ephemeral note; the form has no points picker for them; help leaves out `+25`; hints and replies name the real period. Check: `test/giving-controls.test.ts` (17: actions, admin-only, Settings and Points pages, home) and `test/slack/giving-flow.test.ts` (8); all 591 tests, lint and typecheck green
- [x] 5. Redemptions. Buttons are "Approve" and "Decline (return points)"; approving now says "Their points are set aside until it's ordered." `src/lib/redemptions/deliver.ts`: once a Tremendous gift card's link is saved, Kudos DMs it straight away and marks it delivered when Slack takes the message (one DM, no "Mark delivered"); if it can't be sent (Slack not connected, not linked to Slack, Slack refused) it stays shipped and the queue says why, with "Send the link" (new `sendGiftCardLinkAction`) and "Mark delivered". Wired into ordering, "Send the link" and "Check Tremendous". Pasted codes and physical prizes keep the manual steps. `src/lib/redemptions/auto-approve.ts`: with "Auto-approve gift cards" and Tremendous on, a gift-card request is approved and ordered right after checkout (`after()`), via the same `fulfil()` path (external_id = redemption id, vendor guard, one spend), then delivered; the admins' notice says so. With Tremendous off it never orders: it waits for manual approval and the notice, queue and Settings say why. Check: `test/gift-card-delivery.test.ts` (13, mocked HTTP: both approval modes, refused/pending orders, DM failures and retries, manual codes, other prize types, links never logged); 5 action-level assertions in `test/tremendous-fulfil.test.ts` updated from "stops at shipped" to "delivered" (the brief's change; the lib-level `fulfil()` tests are unchanged); all 604 tests, lint and typecheck green
- [x] 6. Bug fix. Cause: `ActionForm` took "Working…" and the result from `useActionState`, whose transition also carries the page refresh Next starts after an action that calls `revalidatePath()`; when that refresh didn't settle, the button stayed on "Working…" and no message showed, although the write had saved. Now the form keeps its own result and pending state (set when the action answers; the refresh carries on by itself), ignores a second click while running, turns a thrown action into a clear error and a redirect into nothing, and keeps `action={formAction}` so a submit before hydration still posts (never a GET). The adjustment form clears after a success (`resetOnSuccess`), and `adjustPointsAction` only revalidates the pages that show balances. Pattern: `[+-]?[0-9]+` → `[\+\-]?[0-9]+` (the only `pattern` in the app that's invalid with the `v` flag). Check: `test/action-form.test.ts` (jsdom, added as an exact dev dependency `jsdom@30.1.3`; a router stand-in whose refresh never finishes reproduces the stuck button on the old component, 5 of 6 fail there; with the fix the real `adjustPointsAction` saves once and the form returns to idle with "Added 50 points.") and `test/patterns.test.ts` (every `pattern` compiles with `v`); all 612 tests, lint and typecheck green
- [x] 7. Finish. README (giving controls, auto-approve, auto-delivery, staging steps for the migration), `supabase/README.md`, `CLAUDE.md` (allowance convention); `.env.example` unchanged (no new env vars, every value empty); grep found no secrets and no other-product names. Pushed `feat/kudos-giving-controls`; PR https://github.com/AutumnAvi/kudos/pull/4 into `feat/kudos-phase1` (not `main`, not merged); GitHub CI (`checks`: lint, typecheck, test, build) green on `79f163f`. An independent review then found a few issues, fixed below (lint, typecheck, 626 tests and build green locally); CI re-run on the fix commit

## Fixes from an independent review (after the PR opened)

- **A link could be DMed twice** if two "Send the link" clicks (or a click and auto-approve) ran at
  once. Sending is now claimed in the database first (`redemptions.link_dm_at`,
  `claim_redemption_link_dm()` / `release_redemption_link_dm()`, service role only; MemoryStore
  mirrors it): one sender wins, the other is told it's already being sent. A failed DM releases the
  claim so it can be retried right away; a claim older than two minutes is stale. If the DM went
  out but marking it delivered failed, the claim stays and the queue says it was sent.
- **Older shipped Tremendous cards** (DMed by the earlier code) no longer read "hasn't reached
  them yet": the queue says Kudos "hasn't confirmed it reached them" and offers Send again or Mark
  delivered.
- **Checkout can't fail after the request is saved:** the approval mode is read before saving (if
  it can't be read, gift cards wait for an admin), so a retry can't make a second request.
- **Switching to Manual starts a fresh window at that moment** (company default or one person),
  instead of counting every give ever made. Saving Manual again doesn't move it.
- **The result of a submit made before the page was interactive** now shows (the form falls back
  to the server action's own result).
- **The admins' notice for an auto-approved request is sent after the attempt** and says how it
  went (delivered, waiting, failed with the reason, or "an admin picked it up first"). Two
  overlapping finishes of the same Tremendous order (e.g. two "Check Tremendous" clicks) no
  longer report "couldn't save it": if another request already moved it further, that's success.
- **Before the migration runs**, the Supabase store falls back to today's behavior (giving on,
  monthly, manual approval; no per-person table = nobody has their own setting) instead of
  quietly turning giving off.
- Known and left as is: resets are stamped with the app server's clock while ledger rows use the
  database's `now()`, so a reset can be off by the clock difference (normally well under a second).

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **The default amount stays in `settings.monthly_allowance`** (and `Settings.monthlyAllowance` in
  TypeScript). It now means "points per person per reset period". Keeping the column means the
  current value is the default with nothing to copy, the migration stays additive, and the running
  app keeps working until the new code ships. Renaming it would also have meant editing existing
  tests.
- **`can_give` is nullable**, like the other override columns: null = the company default. A row
  can exist just to hold a person's last reset without pinning their on/off switch. Saving a
  person's row from Admin > Points sets the switch explicitly.
- **One window rule for every period:** a window starts at the latest of the period start (in
  `KUDOS_TIMEZONE`), the person's last reset and the company "reset allowances now" time. So
  "Reset allowances now" gives everyone a fresh allowance whatever their period, and a manual
  period only resets that way. A manual allowance that was never reset counts every give.
- **Switching to Manual resets the window** (see the review fixes): "manual" then means "from now
  on, only an admin resets it".
- **Weeks start on Sunday**, the repo's existing convention (`WEEK_STARTS_ON = 0`, the same
  `weekContaining()` the weekly recap uses). **Biweekly** periods are two-week blocks counted
  from Sunday 2026-01-04. **Quarterly** = calendar quarters (Jan, Apr, Jul, Oct 1st).
- **`points_config()` is dropped and recreated** in the migration, because its return columns grow
  (Postgres can't change a function's return type in place). The Phase 2 columns come first, in
  the same order, so the running app keeps working.
- **Giving off + `/kudos @x +10`: the kudos is sent without points**, with "Points aren't turned on
  for you, so it went without points." in the (ephemeral) reply. That's friendlier than refusing
  the whole kudos, and the database still refuses points from them if anything tried to attach
  them. The modal simply has no points picker for them.
- **Settings selects, not checkboxes, for the new defaults.** A select left out of a form keeps its
  saved value, so an older form (or test) that doesn't send them can't switch giving off by accident.
- **Per-person "Giving on" off hides that row's amount and period** and keeps whatever was saved for
  them, so switching someone back on restores their old amount and period.
- **Only Tremendous gift cards deliver themselves.** "Delivered" happens when Kudos's own DM with the
  link goes out (that's the "link is sent" moment). Pasted codes (Tremendous off) keep "Send the
  code" then "Mark delivered", as the brief keeps manual steps for manual prizes. `fulfil()` itself
  still stops at shipped; the DM and the delivered step happen in the action layer, which has Slack.
- **Why a link didn't go out isn't stored.** The queue works it out when it renders (Slack token
  missing, person not linked to Slack, otherwise "Slack didn't confirm the message"), so no new
  column is needed; the action's message has the exact reason at the time.
- **Auto-approve runs right after the checkout response** (`after()`), so checkout stays fast; the
  requester sees "Requested" for a moment, then gets one DM with the link. The approval and spend
  are recorded as `auto-approve (gift cards)`. If the order doesn't finish (refused, waiting at
  Tremendous) it stays approved with the hold kept, as when an admin orders it, and the requester
  gets the usual "approved" DM.
- **Auto-approve with Tremendous off can still be saved**; it just has no effect until Tremendous is
  on, and Settings, the queue and the admins' notice say so.
- **jsdom for the one component test** (`// @vitest-environment jsdom` in that file only; every
  other test still runs in node). It's a dev dependency, pinned exactly like the others.
- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the Phase 2 and
  Tremendous branches: the code needs its migration applied first. Preview deploys aren't part of
  this work.
