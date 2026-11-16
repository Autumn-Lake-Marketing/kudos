# Kudos review fix-all: F1–F29 + K1–K2: progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/fixall-brief.md`. Findings:
`/workspace/session-monitor/review-stack/reports/kudos-full-2026-11-16.md` (file:line refs against
`5998e83`). Branch `feat/kudos-review-fixes` off `origin/feat/kudos-phase1` @ `5998e83`; the PR goes
into `feat/kudos-phase1`, never `main`.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed; this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-review-fixes"] = false`
- [x] 2. Cherry-pick `409b433` (PR #7) as `a2f8a93` and verify K1 / K2 (both tests fail on `5998e83` code, pass after); pinned the clock in the Analytics page tests (one failed on `5998e83` from Nov 16 on, because the 12-month window follows the real date)
- [x] 3. High: F1, F2, F3 (migration `20261116000100_slack_idempotency.sql`; F20 SQL checks and the F8 lock change landed in the same function rewrite)
- [x] 4. Medium data/concurrency: F4, F5, F6, F8, F11, F12, F13, F15, F17 (`7288656`, `79c17c5`; migrations `…0200_bounded_reads`, `…0300_points_safety`, `…0400_save_prize`). F16 moved to step 5 (same SQL function as F7 / F22)
- [x] 5. Medium auth/integration: F7, F9, F10, F14, plus F16 and F22 (`9b95b49`; migrations `…0500_people_sync`, `…0600_vendor_orders`)
- [x] 6. Low: F18–F29 (`f01797e`; F20 / F22 landed earlier; migrations `…0600_vendor_orders` (F19 part), `…0700_auth_guards`, `…0800_gift_code_encryption`)
- [x] 7. Migrations reviewed (each additive, keeps rows, safe to run twice, old signatures kept; run in order on PGlite and on Postgres 17 locally) and listed in `supabase/README.md`; README ("Turning on the review fixes for staging", open-access guard, gift-code key setup / rotation, concurrency tests, production notes), CLAUDE.md conventions and `.env.example` updated
- [x] 8. lint, typecheck, test (1,008 incl. the multi-connection suite against a local Postgres 17), build green locally; diff scanned for secrets (only empty `.env.example` placeholders)
- [x] 9. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/8 ("Supersedes #7 (includes 409b433)"); CI `checks` green on every push (Postgres suite ran on the `postgres:16` service)
- [x] 10. Review stack (cap 5): **passed in round 4** (Opus 9 · Muse Wonder 9 · Grok 9, all APPROVE; Codex skipped in round 4, Codex low). Table in the PR description. Never merged.

## Findings (commit · test)
- [x] K1 linked gift-card amount removal · `a2f8a93` (cherry-pick of `409b433`) · `src/lib/points/prize-form.test.ts`
- [x] K2 repeated `?range=` / `?weeks=` · `a2f8a93` · `test/analytics-ranges.test.ts`
- [x] F1 Slack kudos idempotency · `e5fe299` · `test/db/kudos-idempotency.test.ts`, `test/slack/idempotency.test.ts`
- [x] F2 open access production guard · `e5fe299` · `test/open-access.test.ts`, `src/lib/open-access.test.ts`
- [x] F3 no refund on uncertain Tremendous lookup · `e5fe299` · `test/tremendous-fulfil.test.ts` ("F3: …")
- [x] F4 recap / celebration double posts · `79c17c5` · `test/cron-claims.test.ts`
- [x] F5 home received-kudos query · `7288656` · `test/db/bounded-reads.test.ts` (1,200 received, PGlite), `test/bounded-pages.test.ts`
- [x] F6 1000-row truncation + `getPerson` · `7288656` · `test/supabase-store.test.ts` (fake PostgREST capped at 1000 rows)
- [x] F7 Slack guests / external users · `9b95b49` · `test/slack/guests.test.ts`, `test/db/people-sync.test.ts` (`is_member()` false for a guest)
- [x] F8 reciprocal-gift deadlock · `e5fe299` (kudos) + `79c17c5` (checkout, adjustments) · `test/db-pg/concurrency.test.ts` (fails with the old `for update`), `test/db/points-safety.test.ts` (static)
- [x] F9 open redirect · `9b95b49` · `src/lib/auth/authorize.test.ts` ("safeNextPath")
- [x] F10 vendor order stays with vendor · `9b95b49` · `test/tremendous-fulfil.test.ts` ("F10: …"), `test/db/vendor-orders.test.ts`
- [x] F11 prize save atomicity + limits · `79c17c5` · `test/db/save-prize.test.ts`, `test/prize-save.test.ts`
- [x] F12 idempotent admin point adjustments · `79c17c5` · `test/db/points-safety.test.ts`, `test/bulk-points.test.ts` ("F12: …"), `test/action-form.test.ts`, `test/db-pg/concurrency.test.ts`
- [x] F13 snapshot Tremendous product at request time · `79c17c5` · `test/db/points-safety.test.ts`, `test/tremendous-fulfil.test.ts` ("F13: …")
- [x] F14 admin actions without Slack · `9b95b49` · `test/admin-without-slack.test.ts`
- [x] F15 multi-connection Postgres suite + CI service · `79c17c5` · `test/db-pg/concurrency.test.ts` (allowance, checkout, stock, reciprocal gifts, F1, F12); `.github/workflows/ci.yml` `postgres:16` service
- [x] F16 person upsert race · `9b95b49` · `test/db-pg/concurrency.test.ts` ("F16: …", 6 at once → one row), `test/db/people-sync.test.ts`
- [x] F17 unbounded loads · `7288656` · `test/bounded-pages.test.ts` (home, Admin > Points, streamed ledger CSV), `test/db/bounded-reads.test.ts`
- [x] F18 `points_config()` guard · `f01797e` · `test/db/auth-guards.test.ts`, `test/supabase-store.test.ts` ("F18: …")
- [x] F19 concurrent Mark ordered · `f01797e` · `test/tremendous-fulfil.test.ts` ("F19: …"), `test/db/vendor-orders.test.ts`
- [x] F20 SQL active / not-bot checks · `e5fe299` · `test/db/kudos-idempotency.test.ts` ("F20: …"); MemoryStore mirrors it
- [x] F21 Google provider only · `f01797e` · `test/db/auth-guards.test.ts`, `src/lib/auth/authorize.test.ts`, `test/open-access.test.ts` ("F21: …")
- [x] F22 email linking only for placeholders · `9b95b49` · `test/db/people-sync.test.ts` ("F22: …")
- [x] F23 Tremendous host allowlist · `f01797e` · `test/tremendous.test.ts` ("F23: …")
- [x] F24 apparel stays manual · `f01797e` · `test/fulfillment.test.ts` ("F24: …")
- [x] F25 security headers · `f01797e` · `test/security-headers.test.ts`
- [x] F26 CSV without street / phone · `f01797e` · `test/admin-points.test.ts` ("F26: …")
- [x] F27 site URL in deployed envs · `f01797e` · `test/open-access.test.ts` ("F27: …")
- [x] F28 escape value names / emoji · `f01797e` · `test/slack/value-escaping.test.ts`
- [x] F29 gift-card codes encrypted at rest · `f01797e` · `test/gift-codes.test.ts`, `test/shop.test.ts` ("F29: …"), `test/db/vendor-orders.test.ts` ("F29: …")

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches.
- **Pinned the clock in the Analytics page tests.** One test (12-month chart dates) read the real
  clock and started failing on Nov 16 2026, independent of any change here. The block now fakes
  `Date` at the file's existing `NOW` (Sunday Nov 15 2026); every assertion is unchanged.

- **F1: the key check lives in a new `create_kudos_once()`, not in new arguments.** The brief
  suggested a new argument on `create_kudos_with_points()`. Changing that signature means dropping
  and recreating it, and the existing "safe to run twice" tests re-apply the giving-controls
  migration, which would bring back the old signature beside the new one (ambiguous calls). So
  `create_kudos()` / `create_kudos_with_points()` keep their signatures, and the new service-role
  `create_kudos_once(key, …)` takes an advisory lock on the key, returns the existing kudos with
  `created: false` (before any allowance check, no ledger rows), or calls the right function and
  stamps `slack_request_key` on the new kudos, all in one transaction; a unique index backs it up.
  It returns `{created, kudos}` like `request_redemption_once()`, so the card and DMs go out once.
- **F1: "ack within 3 s" by a time budget, not by always deferring.** The slash command and the
  modal wait up to 2.5 s for prepare + save. In time (the normal case) they answer exactly as
  before (the reply text, or the modal's inline errors). Past that, Slack is answered right away
  ("Sending your kudos…" / modal closed) and the save finishes in `after()`; the result follows
  through `response_url` (slash) or a DM (modal: "Your kudos wasn't sent: …"). Always deferring
  would have lost the modal's inline errors and changed every reply. A replayed request (its key
  already saved) is answered "already sent" / closes the modal without touching anything.
- **F1: every Events API event id is claimed** (`claim_slack_event()`, new
  `slack_event_receipts` table, rows pruned after 7 days), not only those with
  `X-Slack-Retry-Num`: the first delivery has to be recorded for a retry to be recognised.
- **F1 test fixture:** `slashParams()` now gives each command its own `trigger_id`, as Slack
  does (it reused one fixed id, which the new key check correctly treats as a replay).
- **F2: existing open-access tests now opt in with `KUDOS_ENVIRONMENT=staging`.** Their old setup
  (flag only, on Vercel) is exactly what F2 refuses; the assertions are unchanged, and new tests
  cover each refusal.
- **F3 (changed in review round 2): every 404 on a pending order is uncertain** (the brief's rule;
  Codex showed a real case: an order placed in production, then checked after switching to the
  sandbox, looked "never bought" and could be declined). It stays pending (no decline, no refund).
  Recovery is "Send to Tremendous again" on the redemption page: it looks the order up first,
  settles it if found, and otherwise re-sends with the same external_id, which Tremendous never
  buys twice in one account (and never while the first send may still be in flight). Three
  existing tests that asserted "404 = nothing was bought" now assert this. Only a successful
  lookup returning FAILED / CANCELED marks an order failed.

- **F4: claim first, by a conditional update of the existing settings markers** (no new table):
  `update settings set last_… = <week> where last_… is null or last_… <> <week>`; only the run
  that gets a row back posts. A failed post (or a day with nothing to celebrate) puts the old value
  back. Trade-off: a run that dies between the claim and the post skips that week rather than
  posting twice.
- **F5 / F17: new read-only SQL functions** `received_kudos()`, `person_kudos_counts()` and
  `points_balances()` (security invoker, so RLS applies as before). Admin > Points reads balances
  from `points_balances()`, this month's gives/spends, the gives inside current allowance windows
  and the latest 40 entries, and only the redemptions those 40 mention. The ledger CSV streams in
  pages of 1,000 (same file as before). `pointsSnapshot()` still reads one person's own ledger.
- **F8 covers every person lock**, not only the giver in `create_kudos_with_points()`: checkout and
  adjustments take the same lock and could deadlock with a give the same way.
- **F11: the app still plans the change** (`syncChildren()`, unchanged) and `save_prize()` applies
  it in one transaction. It is "security invoker" and service-role only, like every other write
  function here (so the prize actions now use the service-role writer after `assertAdmin()`).
  Photos are uploaded first under a pre-chosen prize id, then their rows go into the same
  transaction; a failed save leaves at most an unused file. The celebration import is now one
  upsert statement (all rows or none) instead of per-row results.
- **F12: wrappers and a `points_requests` table**, not new arguments (same "safe to run twice"
  reason as F1). The key is required: an old page without one is told to reload. The forms get a
  fresh key from the server and make a new one after each success, so a second deliberate
  adjustment is never mistaken for a repeat.
- **F13: a request made before its amount was mapped** (snapshot without a product) uses the
  amount's current mapping when it's ordered, so mapping it afterwards still works. One existing
  test un-mapped the product after the request; it now un-maps it before (same intent).
- **F15: local runs.** The suite skips without `KUDOS_TEST_DATABASE_URL`. I ran it against a
  throwaway Postgres 17 in my scratchpad (not part of the repo); CI uses the `postgres:16` service.
- **New dev dependency:** `pg` / `@types/pg` 8.23.1 (tests only).

- **F7: "outsider" = Slack guest (`is_restricted` / `is_ultra_restricted`) or a profile whose
  `team_id` isn't the workspace's** (`KUDOS_SLACK_TEAM_ID`, else the bot's own from `auth.test`;
  a profile without a team id counts as a teammate, as Slack only leaves it out for the app's own
  workspace in tests). Outsiders are never added; one already in the directory is saved as
  inactive + `is_guest`. `is_member()` also refuses `is_guest` rows. The admin Slack sync now
  saves through the service role (the new upsert function is service-role only), after
  `assertAdmin()`.
- **F9:** control characters, any whitespace and backslashes are refused outright; the rest must
  resolve to the same origin, and only path + query + hash are returned. An encoded `%0a` stays
  as text (it can't change the host).
- **F10:** only a *completed* (`placed`) vendor order that isn't marked ordered is held by the app
  guard (a pending one was already refused by the database with its own tested message). The
  queue shows "Has a Tremendous order: turn Tremendous back on and check it" instead of "Mark
  ordered" for any open vendor order. A database guard makes a vendor's order reference
  permanent; a hand reference for a dead vendor order goes into the admin note.
- **F14:** `getAdminDeps().slack` is a lazy getter; the Settings page asks for it only for the
  channel list. Redemption notifications already skip without a token.
- **F16 / F22 in one function** (`upsert_person_from_slack()`, advisory lock per Slack id). A
  profile whose email belongs to a row with history (or another Slack id) gets its own row with
  no email, so it can't inherit points; an admin can merge them by hand if they really are the
  same person (e.g. a re-created Slack account).

- **F18: a non-member gets no `points_config()` row, and the app reads that as "points off"**
  instead of sending them to `/not-allowed`: that page says "Admins only", and the home page
  already shows a non-member the clearer "your email isn't in the team directory" notice. The
  service role is recognised by the role PostgREST switched to (or its JWT claim).
- **F19: a new `claim_redemption_provider()`** (compare-and-set on the vendor status read before
  ordering) instead of an extra argument on `record_redemption_provider()`, same "safe to run
  twice" reason as F1.
- **F21:** "Google" = `raw_app_meta_data.provider = 'google'` or `'google'` in `providers` (a
  linked identity). The demo and staging stand-ins carry no sign-in method and are unaffected.
- **F23:** the allowed hosts are taken from the existing sandbox / production URL constants;
  another host needs `KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST=1` (still https only).
- **F24 changes three existing tests**: they asserted the old routing (flag on → Printful stub →
  refused). They now assert apparel stays manual with the flag on (and can be ordered by hand,
  one spend), and a separate test keeps the stub's own refusals covered.
- **F26:** the CSV keeps name, city and country; street (both lines), region, postal code and
  phone are left out.
- **F27:** on Vercel without `NEXT_PUBLIC_SITE_URL` sign-in stops with "the site address is
  missing" (`/login?error=site_url`). The open-access test fixture, which models a deployed build,
  now sets a site URL as a real deployment does.
- **F29:** keys are `KUDOS_GIFT_CODE_KEY` (writes + reads) and an optional
  `KUDOS_GIFT_CODE_PREVIOUS_KEY` (reads only, for rotation). The stored code may now be up to
  2,000 characters (ciphertext), typed codes are still capped at 500. Both stores encrypt, so the
  demo store follows the same rules.

### Review round 1 (Opus 8 · Codex 7.5 · Muse Wonder 8 · Grok 7)

Fixed:
- F9 dot segments (Grok R1, blocker): `/.//evil.com` and `/%2e%2e//evil.com` normalized to
  `//evil.com`; a result starting with `//` is now refused.
- People sync (Muse R1, Grok R3): a known Slack user whose email changes to someone else's keeps
  their own email instead of failing the unique index.
- F7 (Grok R2, Opus R2, Codex R2/R3): every outsider (guest *or* other organization) is saved
  `is_guest`; the workspace check fails closed when `auth.test` fails; `/kudos balance` / `prizes`
  and the form's picker answer a guest clearly (Opus R1); README / Needs Avi: run **Sync Slack
  users** once after deploy to mark rows saved before this change.
- F13 in the queue and detail page (Muse R2, Opus R3): they use the request's snapshot product.
- F10 detail page (Muse R4): with the vendor off and its order open, no hand steps are offered.
- F29 (Muse R3, Opus R4): a malformed key never 500s; plain-text codes still read and encrypted
  ones show the notice. Rotation docs (Codex R6): keep the previous key; one previous key only.
- F1 budget (Codex R4): counts from when the request arrived.
- F17 (Codex R5): a manual-period giver never reset adds only their own gives.
- F11 (Opus R6): no thousands separators (not needed for the cap). Enterprise Grid note (Opus R7).

Declined:
- Codex R1 (F3 404): declined in round 1, **accepted in round 2** (see the F3 decision above).
- Codex R2 (refresh every known profile from Slack before authorizing): one `users.info` per
  person per kudos for a one-time upgrade; the required post-deploy sync closes it instead.
- Opus R5 (streamed CSV pages by offset): acceptable for an export of an append-only ledger.

### Review round 2 (Opus 8 · Codex 8 · Muse Wonder 8 · Grok 8)

Fixed:
- Admin → Points counted a manual giver's recent gives twice (Muse R5, Grok R4, Opus R9, Codex R7):
  entries are de-duplicated by id; more than 10 never-reset manual givers read all gives once.
  The test now asserts the displayed "used" number.
- A failed `auth.test` (Muse R6, Opus R8/R10): an event still updates someone already in the
  directory (a new guest is deactivated at once), nobody new is added, and the `/kudos` form
  still opens without a picker.
- F1 budget (Codex R4): the whole slash command and the modal's replay check now run inside the
  raced work, so even reads slower than the whole budget get Slack an answer in time.
- F3 404 (Codex R1, re-raised): see the F3 decision above.

### Review round 3 (Opus 7.5 · Codex 8 · Muse Wonder 8 · Grok 8)

Fixed:
- While `auth.test` fails, an event could reactivate someone a sync had excluded (all four;
  Opus / Codex blocker): now an existing row can only be demoted (left, or became a guest), and
  nobody is added or promoted until the workspace can be checked.
- Known teammates could not send kudos while `auth.test` failed (Muse R8): their saved guest flag
  is used instead.
- A refused resend (e.g. 401) after an uncertain first send unlocked a refund (Codex R1, blocker):
  any failure while sending a pending order again keeps it pending.
- "Send to Tremendous again" wording (Opus R12): it won't buy twice *in the same account*; check
  the API key and base URL first. Comment (Opus R13). Late slash replies are generic (Muse R10,
  Opus R14).

Declined:
- Muse R9 (two simultaneous "send again" clicks): Tremendous keys the order by the redemption id
  (no second purchase), the spend is unique in the database, and settling tolerates a click that
  already finished it; the worst case is one confusing message.
- Muse R11 (more than 10 never-reset manual givers read every give): only when the company itself
  runs manual allowances that were never reset, where the whole history is the allowance window;
  aggregating it in SQL is a larger change than the fix needs.

### Review round 4 (Opus 9 · Muse Wonder 9 · Grok 9; Codex skipped, Codex low) — passed

- Fixed: a missing space in the "Send to Tremendous again" help text (Opus R15).
- Declined: Opus R16 (while `auth.test` fails, a `user_change` moving a teammate to another
  organization saves the new team but leaves them active until the next sync; `prepareKudos`
  refuses them as soon as the workspace can be checked, and the sync fixes the row).

## Needs Avi / staging

- **Required before this deploys to kudos-staging:** set `KUDOS_ENVIRONMENT=staging` (or open
  access turns off and everyone has to sign in with Google). `NEXT_PUBLIC_SITE_URL` must be set
  on Vercel (sign-in no longer falls back to the request's Host there).
- **Optional:** `KUDOS_GIFT_CODE_KEY` (`openssl rand -base64 32`, encrypts gift card codes),
  `KUDOS_SLACK_TEAM_ID` (workspace id; empty = the bot's own), `KUDOS_PRODUCTION_HOSTS` (the real
  site's domain). Never `KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST` on staging or production.
- **Migrations to apply on staging, in order** (none applied anywhere):
  1. `20261116000100_slack_idempotency.sql`
  2. `20261116000200_bounded_reads.sql`
  3. `20261116000300_points_safety.sql`
  4. `20261116000400_save_prize.sql`
  5. `20261116000500_people_sync.sql`
  6. `20261116000600_vendor_orders.sql`
  7. `20261116000700_auth_guards.sql`
  8. `20261116000800_gift_code_encryption.sql`
- **After the code deploys, run Admin → People → Sync Slack users now once** (F7): rows saved
  before this change don't know who's a guest or from another organization until a sync (or a
  `user_change` event) marks them.
- Close PR #7 (this PR includes `409b433`).
