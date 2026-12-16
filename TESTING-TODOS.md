# Kudos automated testing and CI gate (MRP-20): progress

Branch `feat/kudos-testing` off `origin/feat/kudos-phase1` @ `74bba21` (the Coach connector, PR #31, is
already merged there; worktree `/workspace/kudos-app-feat-kudos-testing-wt`). ONE PR into
`feat/kudos-phase1`, never `main`. No merge, deploy, live database or Slack writes;
`vercel.json` `git.deploymentEnabled["feat/kudos-testing"] = false`. Ticked after every step.

## Why (Avi, Dec 16)
- Functional bugs should be caught by automated tests before Avi sees anything; his manual review is
  for design and feel only.
- So every PR runs real browser tests of the main flows against a real, throwaway database, and those
  checks can block a merge.

## Steps
- [x] 1. Read the files in the brief; this file (plan, decisions)
- [x] 2. Instructions conflict: CLAUDE.md rule 1 (merge rule); search the repo for other "never merge" rules
- [x] 3. Test sign-in (`src/lib/test-mode.ts`, `POST /api/test-auth/sign-in`) + unit tests
- [x] 4. e2e database: Supabase local (CLI) in CI, the e2e seed, snapshot + reset between spec files
- [x] 5. Playwright e2e: give kudos, redeem (double submit, two tabs), admin overview counts, approve /
  mark redeemed, rewards manager, signed-out redirect
- [x] 6. CI job `e2e` (same triggers as `checks`), report + diffs uploaded; docs/ci-required-checks.md
- [x] 7. Screenshot comparisons: the rewards store (member) and the admin overview (admin, rewards manager)
- [x] 8. Verification guide `.cursor/skills/verify-kudos/SKILL.md`; CLAUDE.md Tests line and README
- [x] 9. Fleet build rule: acceptance checklist in the PR (before coding), screenshots and flow videos
  attached (`docs/screenshots/testing/`), each item marked pass
- [x] 10. Local checks (lint, typecheck, test, build, test:built), push, ONE PR (#32), CI green (checks + e2e 20/20)
- [x] 11. Review stack (security / auth / CI change: up to 5 rounds): **passed in round 3**, Fable 9 ·
  Codex 10 · Grok 9 (all APPROVE; round 2 had met the pass rule, round 3 reviewed the shared nit's fix);
  Gemini Neon skipped every round (forced by the picker). Verdict recorded with `review_pick.py`; table
  in the PR description; stopped at ready-to-merge, never merged

## Decisions
- **Test sign-in mints a real Supabase session** on the local stack (admin magic link, verified
  server-side; nothing emailed) for a seeded `e2e-…@example.com` teammate, instead of a signed
  cookie that `getSessionState()` trusts. The test people are seeded like real teammates (a
  `slack_oidc` identity in workspace `TE2E00000`, a directory row, a role), so the Kudos gate,
  `auth_email()` / row level security and the role guards run unchanged. A cookie stand-in reading
  through the service role (like open access) would skip RLS: members would see `stock_hidden`
  rewards, so the store screenshot would show a state production never shows, and an RLS
  regression on a member page would pass. `session.ts`, `proxy.ts`, demo mode, open access and the
  Slack gate are untouched; the brief's conditions a–f gate the route, plus g: the Supabase URL
  must be local (so it can never sign anyone in to the shared project), and any `*.vercel.app` host
  is refused too.
- **Slack in test mode goes to a local fake** (`e2e/fake-slack.ts`, `KUDOS_TEST_SLACK_API_URL`, honoured
  only while test mode is on and only for a localhost URL), so e2e never calls slack.com, even with a
  fake token, and a spec can check that the kudos card was posted.
- **Test data marker without a migration:** emails `e2e-…@example.com`, names "E2E …", directory ids
  starting `e2e0`; test sign-in accepts only `TEST_USERS` whose seeded row has such an email. No
  migration in this PR.
- **Reset:** a snapshot of every `public` table (schema `e2e_snapshot`, made after the seed) restored
  in one transaction before **every** test (stricter than per file; under a second).
- **e2e runs in CI, not on this box:** no Docker daemon here, and the fleet rule keeps heavy runs in
  CI. Lint, typecheck, `npm test`, build and `test:built` run locally.
- **Screenshot baselines are made in CI** (`ubuntu-24.04`, Playwright 1.65.2's Chromium), from the
  first run's `*-actual.png`, reviewed before committing; a missing baseline fails in CI
  (`updateSnapshots: "none"`), so it can't pass silently on the retry. Tolerance
  `maxDiffPixelRatio: 0.002`, `threshold: 0.2`. A `workflow_dispatch` input makes new ones on purpose.
- **A flaky existing test fixed on the way:** `test/qr/public.test.ts` checked the whole QR page
  against `U[A-Z0-9]{6}` (a Slack id), and the page's random form token matched it by chance (~4% of
  runs; it failed CI's `checks` once here). The token's value is blanked before that check; the rest
  of the page is still checked.
- **Every date on the screenshots is fixed:** the e2e requests have fixed dates and the e2e seed pins
  the one fake-seed request that shows on the overview, so nothing is masked.
- **Sessions reused within a run:** the local Supabase allows 30 sign-in verifications per 5 minutes,
  so each test teammate signs in through the route once per worker and later tests reuse the cookies.
- **Draft PR first**, to hold the acceptance checklist before coding (fleet build rule 1).
