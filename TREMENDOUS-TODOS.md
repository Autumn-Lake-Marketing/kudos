# Tremendous sandbox fulfillment progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Each step is checked off only after its Check (from the Tremendous brief) passes.

- [x] 1. Orient: worktree on `feat/kudos-tremendous`, based on `4bcd80f` (`origin/feat/kudos-phase1`, Phase 2 merged); read fulfillment code, tests, Phase 2 spec; checklist added
- [ ] 2. Repo-only migration: Tremendous product id on `prize_denominations`; provider status / error fields on `redemptions`; service-role function to record vendor attempts; decline guard; tight RLS
- [ ] 3. Tremendous client + adapter (idempotent `POST /orders`, `LINK` delivery, `GET /products`, `GET /funding_sources`); disabled path makes no HTTP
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
