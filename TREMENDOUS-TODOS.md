# Tremendous sandbox fulfillment progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Each step is checked off only after its Check (from the Tremendous brief) passes.

- [x] 1. Orient: worktree on `feat/kudos-tremendous`, based on `4bcd80f` (`origin/feat/kudos-phase1`, Phase 2 merged); read fulfillment code, tests, Phase 2 spec; checklist added
- [x] 2. Repo-only migration `20261111000100_tremendous_fulfillment.sql` (not applied anywhere): `prize_denominations.tremendous_product_id`; `redemptions.provider_status` / `provider_message` / `provider_updated_at`; service-role `record_redemption_provider()`; `redemptions_vendor_guard` trigger; no new tables or policies. Types, both stores, fake data and the prize form updated; PGlite tests green
- [x] 3. `src/lib/fulfillment/tremendous/` (config, client, adapter) replaces the Tremendous stub; Printful stays a stub in `stubs.ts`. Idempotent `POST /orders` (201 replay / 409 → reuse via `GET /orders/{external_id}`), `LINK` delivery, `generate_link`, `GET /products`, `GET /funding_sources`. Flag off = the existing "turned off" error with no HTTP. `test/tremendous.test.ts` (mocked HTTP via `test/fake-tremendous.ts`) covers create, retry after timeout (one purchase), 409 reuse, pending/check, disabled/missing config/missing mapping, error mapping
- [x] 4. Admin: Tremendous product ID per amount on the prize form, product search/lookup on the prize page (`searchTremendousProductsAction`), "Order / Retry with Tremendous" and "Check Tremendous" (`checkVendorOrderAction`) in the queue, balance on Settings (one `GET /funding_sources`, only when on), provider status shows presence only. `fulfil()` + `checkVendorOrder()` + `providerForRedemption()` wired. Check: flag off = manual, nothing sent or recorded; flag on + mapped product = one idempotent order (`test/tremendous-fulfil.test.ts`, `test/fulfillment.test.ts`)
- [x] 5. The reward link is saved through `transition_redemption()` into `redemption_codes` (requester/admin RLS), DMed with the existing `notifyRequester` (shown as "Open your gift card", never in the alert text, sent once), shown as a link on the requester's page; never in CSV exports or logs. Success = `approved → ordered` (one spend) `→ shipped`; failures stay approved with the reason and retry safely; no decline after ordered. Tests in `test/tremendous-fulfil.test.ts`
- [x] 6. lint, typecheck, test (511) and build green; README (Fulfillment providers → Tremendous sandbox, staging steps and the Vercel env vars), `supabase/README.md`, `CLAUDE.md` rule 7, `.env.example` (`KUDOS_TREMENDOUS_BASE_URL=` added, every value empty); grep found no secrets and no other-product names in user-facing copy; demo-mode render check of the queue, Settings and prize pages (flag on, no key, so no HTTP)
- [x] 7. Pushed `feat/kudos-tremendous`; PR https://github.com/AutumnAvi/kudos/pull/3 into `feat/kudos-phase1` (not `main`, not merged) lists the Vercel `kudos-staging` env vars and the migration-first step; GitHub CI (`checks`: lint, typecheck, test, build) green on `1b35ff3`

## Notes

- The optional live sandbox smoke test was skipped: the box-only sandbox key isn't in this
  process environment (only its presence was checked; no value was read). Every Tremendous
  test mocks HTTP.
- API field names checked against developers.tremendous.com (Nov 10 2026): `POST /orders` takes
  `external_id`, `payment.funding_source_id` and one `reward` (`products`, `value.denomination`,
  `value.currency_code`, `recipient`, `delivery.method`). It answers 200 for a new order, 201
  for a replay of the same `external_id` with the same payload, and 409 when the `external_id`
  is already used with different parameters. `GET /orders/{id}` accepts the external id too. The
  reward link is only in the `POST /orders` response (`rewards[].delivery.link`); later, a new
  link comes from `POST /rewards/{id}/generate_link`. `GET /products` returns `products[]`
  (`id`, `name`, `currency_codes`, `skus[].min/max`). `GET /funding_sources` returns
  `funding_sources[]` (`id`, `method`, `meta.available_amount`, `meta.currency_code`).

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **Vendor state lives on `redemptions`** (`provider_status` pending / placed / failed,
  `provider_message`, `provider_updated_at`), as the brief suggests, instead of a new table. The
  existing select policy (requester and admins) covers them, like `provider` and `provider_ref`.
  `provider_message` only ever holds wording that's safe to show (never a key, link or code).
- **A vendor attempt never changes status or points by itself.** `record_redemption_provider()`
  only saves the attempt; points still move only through `transition_redemption()` (spend once
  on `ordered`). A failed or still-pending vendor order leaves the redemption at `approved` with
  the hold kept. No new statuses.
- **Guard trigger instead of editing `transition_redemption()`** (keeps the migration additive):
  while a vendor order is pending or placed, declining is refused (it would return points for a
  card that may still be bought), and while it's pending, marking it ordered by hand is refused
  (it could buy it twice). It runs inside the locked transition, so there's no race.
  `MemoryStore` mirrors it.
- **Product id format:** Tremendous ids are 4-20 capital letters/digits (from their API schema);
  the form upper-cases what the admin types and the column has a check constraint. An empty
  field on the form clears the mapping; a save that leaves the field out keeps it.
- **Sandbox by default.** `KUDOS_TREMENDOUS_BASE_URL` empty = `https://testflight.tremendous.com/api/v2`;
  any other value must be https and is used as given (production only when set on purpose).
  The Settings label says "(sandbox)" or "(live account)" from the URL.
- **One reward per order, LINK delivery, USD.** Kudos amounts are US dollars, so orders use
  `currency_code: USD` and the product search lists USD products. The recipient's name and
  email go on the reward for Tremendous's records; with LINK delivery Tremendous sends nothing.
- **Idempotency:** `external_id` is the redemption id. A 201 replay or a 409 (same id,
  different details, e.g. the product mapping changed) both reuse the existing order (409 →
  `GET /orders/{external_id}`). If the replay carries no link, a fresh one comes from
  `POST /rewards/{id}/generate_link` (Tremendous only returns links at creation).
- **Order states:** `EXECUTED` = done (link saved and sent). `OPEN` / `PENDING APPROVAL` /
  `PENDING INTERNAL PAYMENT APPROVAL` / `PENDING SETTLEMENT` (and any state we don't know) =
  pending: nothing spent, the admin checks it later. `FAILED` / `CANCELED` = failed.
- **Errors are admin-safe text** built from the status code and Tremendous's short
  `errors.message` / `errors.payload` (links stripped, key scrubbed, 240 chars max). No request
  or response bodies are logged anywhere. Requests time out after 15 seconds.
- **With Tremendous on, every gift card goes through it.** An amount with no product ID fails
  clearly ("isn't linked to a Tremendous product yet", no HTTP call) and stays approved; map it
  and retry, or turn Tremendous off to buy by hand. Custom, apparel and donation prizes stay
  manual. A gift card already ordered by hand stays manual after Tremendous is turned on, and
  one Tremendous completed stays with Tremendous only while it's on.
- **Uncertain vs definite failures.** A timeout, network error, 5xx or unreadable answer may
  still have created the order, so the redemption stays `pending` ("Not confirmed yet") and the
  queue only offers **Check Tremendous** (a GET by order id, or by the redemption id as
  `external_id`; never a purchase). A refusal (4xx), a missing mapping or setting, a `FAILED` /
  `CANCELED` order, or "no such order" is `failed`: retry or decline. A pending/placed order is
  marked `pending` *before* the POST, so a decline can't slip in while it's in flight.
- **"Order with Tremendous" on a pending order just checks it** (no second POST).
- **Product search** lists USD products whose name contains the text, or the exact product ID,
  and says which of the prize's amounts each one sells (from `skus[].min/max`). It's a server
  action shown only when Tremendous is on; saving a product ID doesn't call Tremendous.
- **Balance** is shown on Settings → Fulfillment providers when Tremendous is on (one
  `GET /funding_sources` per page view; `meta.available_amount`, which Tremendous notes may lag
  a little). Never shown: the key or any other value of an env setting.
- **Stops at `shipped`.** A Tremendous gift card goes `approved → ordered → shipped` in one
  click (the link is the "code", like a pasted one); the admin marks it delivered as before. The
  requester gets one DM, for `shipped`, with the link (not separate "ordered" and "shipped" DMs).
- **The link is stored**, as the brief asks, in `redemption_codes` with the same tight RLS as
  pasted codes (Tremendous suggests not storing links; Kudos keeps it so the requester can open
  it again from their redemption page). It's never logged, exported or put in an alert's text.
- **This branch doesn't auto-deploy** (`vercel.json` `git.deploymentEnabled`), like the Phase 2
  branch: the code needs the new migration first. Preview deploys aren't part of this work.
- **Fixes from an independent review (before the PR):**
  - A completed (`EXECUTED`) order is never recorded as a failure. If its link can't be
    fetched, it's still marked `ordered` (one spend) with a note, and **Send the link** fetches
    it later. A `placed` attempt never goes back to pending or failed (enforced in
    `record_redemption_provider()` and mirrored in `MemoryStore`), so a bought card can't be
    declined.
  - "No such order" within 2 minutes of sending is "not confirmed", not "nothing was bought"
    (the first request may still be on its way), and checking again doesn't restart that wait.
  - Tremendous answers every repeat of an `external_id` with the first order (from its docs), so
    a `FAILED` / `CANCELED` order isn't offered as a retry: the queue says to decline it (the
    points go back) so the person can request it again, or to buy it by hand with Tremendous off.
    The test fake now behaves the same way.
  - Printful routing is exactly as before for every step (only gift cards stay with the
    provider that ordered them).
