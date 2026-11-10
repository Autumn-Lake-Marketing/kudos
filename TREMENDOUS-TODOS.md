# Tremendous sandbox fulfillment progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Each step is checked off only after its Check (from the Tremendous brief) passes.

- [x] 1. Orient: worktree on `feat/kudos-tremendous`, based on `4bcd80f` (`origin/feat/kudos-phase1`, Phase 2 merged); read fulfillment code, tests, Phase 2 spec; checklist added
- [x] 2. Repo-only migration `20261111000100_tremendous_fulfillment.sql` (not applied anywhere): `prize_denominations.tremendous_product_id`; `redemptions.provider_status` / `provider_message` / `provider_updated_at`; service-role `record_redemption_provider()`; `redemptions_vendor_guard` trigger; no new tables or policies. Types, both stores, fake data and the prize form updated; PGlite tests green
- [x] 3. `src/lib/fulfillment/tremendous/` (config, client, adapter) replaces the Tremendous stub; Printful stays a stub in `stubs.ts`. Idempotent `POST /orders` (201 replay / 409 → reuse via `GET /orders/{external_id}`), `LINK` delivery, `generate_link`, `GET /products`, `GET /funding_sources`. Flag off = the existing "turned off" error with no HTTP. `test/tremendous.test.ts` (mocked HTTP via `test/fake-tremendous.ts`) covers create, retry after timeout (one purchase), 409 reuse, pending/check, disabled/missing config/missing mapping, error mapping
- [ ] 4. Admin: product id per denomination, product search/lookup, retry and check-status actions, sandbox balance; `fulfil()` wired for gift cards
- [ ] 5. Link stored in `redemption_codes`, Slack DM via existing notify, status transitions (spend once, failures stay approved)
- [ ] 6. Mocked HTTP tests; lint, typecheck, test, build green; README and `.env.example`; grep for secrets and other-product names
- [ ] 7. Push; open one PR into `feat/kudos-phase1` (not `main`); Vercel env vars in the PR body; CI green

## Notes

- The live sandbox smoke test is skipped: `KUDOS_TREMENDOUS_SANDBOX_API_KEY` isn't in this
  process environment. Every Tremendous test mocks HTTP.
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
