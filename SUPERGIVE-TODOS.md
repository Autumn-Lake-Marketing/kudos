# Kudos: super admins give any number of points, with the gift card value shown: progress

Brief: `/workspace/kudos/supergive-brief.md`. Branch `feat/kudos-super-give` off
`origin/feat/kudos-phase1` @ `0c6a9f2` (worktree `/workspace/kudos-app-feat-kudos-super-give-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated live,
the live Slack app is not edited, and no real Slack, Supabase or Tremendous call is made (tests use
the fakes). Progress is ticked here after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`0c6a9f2` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-super-give"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Any amount for super admins. Slack form: a super admin keeps the preset picker and gets "Or type any amount" under it (`number_input`, `is_decimal_allowed: false`, `min_value: "1"`, optional, block `points_custom`); typed beats preset (`chosenPoints()`); 0, negative, decimals or text get "Enter a whole number of points, 1 or more." and over 100,000 gets "You can give up to 100,000 points per person." as an inline `response_action: errors` on that box, before anything is read or saved. Members and regular admins: unchanged (no typed field, only the presets they can afford). Server: `checkGive()` takes any whole number up to `MAX_POINTS_PER_PERSON` only when `unlimited` (the counted role from the store); `prepareKudos()` refuses a non-preset amount from anyone else with "Points can be 10, 25 or 50 per person." and nothing is written (also when their points would otherwise be left off); `MemoryStore` and **migration `20261123000100_kudos_super_give.sql`** (`create_kudos_with_points()`: presets only, except a counted super admin, who may give 1..100,000 per person; the role is read under the giver's lock). `/kudos @x +37 …`: for a super admin any `+N` is points (`parseKudosCommand(…, { anyAmount })`, only looked up when the text has `+digit`); `@x +37` with no message opens the form with 37 typed in; others keep today's behaviour. Approval flow, the posted card, the recipient's DM and balances use the amount exactly like a preset. Tests: `src/lib/points/super-give.test.ts`, `test/slack/super-give-flow.test.ts`, `test/db/super-give.test.ts` (PGlite); the old "a super admin is held to the presets" expectations in `super-admin.test.ts`, `super-admin-flow.test.ts` and `test/db/roles.test.ts` now expect the new rule (any amount accepted, over 100,000 refused)
- [x] 3. Gift card dollar line (super admins only), at the bottom of the points section (context block `points_value`): nothing chosen = "Each point is $0.10 in gift cards."; one person "1 person × 50 points = 50 points = $5.00 in gift cards (each point is $0.10)." (nobody picked yet: "50 points = $5.00 …"); several "3 people × 50 points = 150 points = $15.00 in gift cards (each point is $0.10)." (`giftCardValueText()`; whole cents rounded down with `centsForPoints()`, which `maxClaim()` now uses too, so there is one conversion; `rateText()` / `moneyText()`). Live: `dispatch_action` on the picker, the typed box (Enter) and the recipients, then `views.update` (`kudosModalRedraw()`, hash kept, `hash_conflict` dropped) with every input on its own block_id and the metadata (template, rev, shortcut context) carried over, the points re-read from the store; template clicks keep the typed amount. Preset labels for super admins: "+50 points ($5.00)". Tests: the same files
- [x] 4. README ("### Super admins: any amount", the Super admins bullet, "## Super admins: any amount, for staging (Avi)"), `supabase/README.md`, CLAUDE.md conventions, `test/docs.test.ts`. **Migration: `20261123000100_kudos_super_give.sql` (the brief expected none; see Decisions). Slack manifest: no change (`dispatch_action` uses the interactivity URL the app already has). New env vars: none.** Local: lint ✓, typecheck ✓, `npm test` ✓ (1,557 passed, 23 skipped: the multi-connection Postgres suite without `KUDOS_TEST_DATABASE_URL`), build ✓. Screenshots (desktop 1640 + phone 390) in `docs/screenshots/super-give/`: the Slack form mock rendered from the real `kudosModal()` JSON (super admin opened with the rate line, 2 people + "+50 points ($5.00)", 3 people with 37 typed, 200000 refused inline, a member's unchanged form); no server, network or real Slack
- [x] 5. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/16; CI `checks` green on `208f577`
- [x] 6. Review stack (max 5 rounds, permissions, target 9/10): **passed in round 4** (Opus 9 · Gemini Neon 9 · Grok 9, all APPROVE; Codex skipped in round 4, signed out); verdict recorded with `review_pick.py`; table in the PR description. Stopped at ready-to-merge; never merged
  - Round 1 (`b3ddbf6`): Opus 9 · Codex 8 · Gemini Neon 8 · Grok 7. Fixed: a super admin's `+N` takes every digit, so `+1000000` is refused instead of posted as message text (Opus F3, Grok F1, Neon F1); `/kudos @x +100001` with no message replies with the limit instead of opening the form without it (Codex F2, Grok F2); two quick changes share a hash, so the newer redraw got `hash_conflict` and was dropped, leaving an old line: it is now sent once more without the hash (Codex F1, Grok F4); a refusal goes on a block the submitted view has (Grok F3); one "has a point value" check (Neon F2); the points redraw reads only active templates (Neon F3). Declined: Opus F1 (Enter-only redraw for the typed box is a logged decision; the hint says so and the line names the amount it was worked out for); Opus F2 (noted in the PR: a member's non-preset `+N pts` is refused, not sent without points, per the brief)
  - Round 2 (`bd24161`): Opus 9 · Codex 8 · Gemini Neon 8 · Grok 8. Fixed: the round 1 hashless retry could undo a newer template redraw, so a conflicting points redraw is dropped again (Codex F1, Opus F5); a typed amount equal to a preset is still refused from a member or admin (Codex F3); the over-limit reply only for a super admin's text (Opus F4, Neon F4, Grok F6); `+1,500` / `+100,000` read with their thousands (Grok F5); the line counts at most 10 people (Grok F7)
  - Round 3 (`9b55905`): Opus 8 · Codex 9 · Gemini Neon 8 · Grok 8 (all four accept the hash_conflict tradeoff). Fixed: a super admin's `+N` takes the whole digit-and-comma run, so a badly placed comma (`+1,5000`, `+15,00`, `+1000,000`) gets "Write the points as a whole number, like +1500 or +1,500." instead of a smaller amount (Opus F7, Neon F5, Grok F5); the line names one person too ("1 person × 50 points = …"), so a line one change behind is visibly behind (Opus F6)
  - Round 4 (`f96afbe`): Opus 9 · Gemini Neon 9 (retry after Cursor's "no progress" stop) · Grok 9, all APPROVE; Codex skipped (signed out). Added the README sentence on `+1,500` and the comma reply (Opus F9, docs only). Declined: Opus F8 (`+0,500` reads as 500, the amount meant), Opus F10 (a repeated mention's amount was already dropped before this change), Neon F6 (`+1,,500`, a double-tapped comma, reads as 1 point; rare, the card shows it and an admin can fix it with an `adjust` entry; listed under Needs Avi)

## Decisions
- **Steps 2 and 3 are one commit**: they change the same form builder (`pointsBlocks()`) and the
  same tests, so splitting them would have left a half-built form in between.
- **Typed beats preset** when both are filled in (the brief's rule). The typed box's hint says so.
- **Limit: 100,000 points per person per kudos** (`MAX_POINTS_PER_PERSON`), the same as the
  point options' own check in the database; 10 people × 100,000 is the most one kudos can carry.
- **A migration was needed** (the brief expected none): `create_kudos_with_points()` refused every
  amount that isn't a preset, super admins included. `20261123000100_kudos_super_give.sql` replaces
  only that function (same signature, same grants, no rows changed). See Needs Avi.
- **The typed box has `min_value: "1"` but no `max_value`**, so an amount over the limit reaches
  the server and gets our inline error naming the limit (Slack's own message wouldn't say why).
- **The typed box redraws on Enter, not on every character**: a `views.update` while someone is
  typing would take the cursor out of the box. The hint says "Press Enter to see what it's worth."
  Changing the picker or the people redraws at once.
- **`/kudos` keeps the `+N` form**: for a super admin every `+N` from 1 is points (so their "+1
  for the demo" is now 1 point); a bare number with no `+` stays message text for everyone, as
  today (`@x 3 bugs fixed` must not become 3 points).
- **A points redraw that gets `hash_conflict` is dropped**, as template redraws are. Round 1
  tried sending it again without the hash; round 2 showed that can undo a newer template redraw
  (the template's new message box and the words typed after it), which is worse than a line that
  is one change behind. Slack's views.update has no way to read the current form, so the newest
  of two changes within the same second can lose; the line names the amount and the number of
  people it was worked out for (so it is visibly behind), each preset shows its own dollars, and
  the next change redraws it.
- **A typed amount is for super admins even when it equals a preset**: the form marks it as
  typed and the server refuses it from anyone else.
- **A super admin's `+N` reads thousands separators** (`+1,500`), so `+100,000` is never 100
  points; a badly placed comma is refused with a reason; punctuation straight after the number
  (`+1,500.`) keeps today's rule (message text). Members keep today's `+N` (no separators).
- **The line says "1 person × …" for one person** (the brief's example has no people part):
  with Slack's hash protection a line can be one change behind, and naming the people makes that
  visible. With nobody picked yet it is just "50 points = $5.00 in gift cards (…)".
- **A non-preset amount from a member or admin is refused, not left off**, even when their points
  would otherwise be dropped (switch off / admin-only mode): the brief asks for a clear refusal
  with nothing written.
- **No point value set: no dollar line and no dollar labels** (the typed box still shows, without
  "Press Enter…", and nothing redraws).
- **Dollar labels on presets for super admins**: "+50 points ($5.00)" fits easily in Slack's 75
  characters (the longest preset, 100,000, is "+100000 points ($10,000.00)" at $0.10).
- **The dollar line and labels are super-admin only** (Avi's note); members and regular admins
  see exactly what they saw before.

## Needs Avi
- Optional follow-up (review nit, not blocking): a super admin's double-tapped comma in `/kudos`
  (`+1,,500`) is read as 1 point; a one-character pattern change would refuse it instead.
- Run `20261123000100_kudos_super_give.sql` on staging **before** merging (README: database
  first). With the new code on the old database, a super admin's typed (non-preset) amount is
  refused with "Points must be one of the allowed amounts (…)" and nothing is saved; presets work.
