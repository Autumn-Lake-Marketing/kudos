# Kudos admin emails out of the code (MRP-20 follow-up): progress

Branch `feat/kudos-admin-emails` off `origin/feat/kudos-phase1` @ `98c4e14` (the Coach connector,
PR #31, and the testing PR #32 are already there; worktree
`/workspace/kudos-app-feat-kudos-admin-emails-wt`). ONE PR into `feat/kudos-phase1`, never `main`.
No deploy, no live database change, no history rewrite; `vercel.json`
`git.deploymentEnabled["feat/kudos-admin-emails"] = false`. Ticked after every step.

## Why (Avi, Dec 17)
- The repo may go public once the owner's personal admin emails are out of the current tree and in
  settings (the `admin_allowlist` table). Old commits keep them; history is not rewritten.

## Steps
- [x] 1. Acceptance checklist in the PR description before coding (draft PR)
- [x] 2. Owners from `public.admin_allowlist` (service role, per request, fail closed); every caller;
  unit tests
- [x] 3. Init migration seeds `owner-1..3@example.com` placeholders; DB tests on the placeholders
- [x] 4. README, `.env.example`, tests, TODO docs: no personal email; the new behaviour described
- [x] 5. Screenshots: retake the 12 that showed the email in the header; look at every image and video
  (retaken in CI as the e2e super admin, run 50076483485; 141 images and every video frame OCR'd and
  matched: 0 hits)
- [x] 6. Repo-wide personal-email check in CI `checks` (fails on the base, passes on the head)
- [x] 7. Verification guide (`.cursor/skills/verify-kudos/`): owners, open access, the check
- [x] 8. Fleet build rule: checklist marked with proof, screenshots and the owner-flow videos in the PR
  (`docs/screenshots/admin-emails/`)
- [x] 9. Local checks (check, lint, typecheck, test, build, test:built; e2e in CI: no Docker here), push,
  CI green (`checks` + `e2e`), "Before deploy on staging" in the PR
- [x] 10. Review stack (security change: up to 5 rounds): **passed in round 3**, Fable 9 · Codex 9 ·
  Grok 9 (all APPROVE; round 1 Fable 7 · Codex 8 · Grok 9, round 2 Fable 7 · Codex 9 · Grok 9);
  Gemini Neon skipped every round (forced by the picker). Merge into `feat/kudos-phase1` only when
  `checks` and `e2e` are green on the head

## Decisions
- **Two modules, one place for owners.** `src/lib/auth/allowlist.ts` keeps `normalizeEmail()` and
  the pure owner rules (no addresses, no server-only imports: `src/proxy.ts` imports it through the
  open-access check, so it can't pull in the service client). The server-only loader is
  `src/lib/auth/owners.ts` (`getOwnerEmails()` with React `cache()`, `isOwnerEmail()`). The only
  list of owners is the table.
- **Service role through `getOwnerReader()`** in `src/lib/data` (like `getQrStore()`), so the unit
  tests' data-layer mocks hand it the in-memory store. Code that already has a service-role store
  (Slack, crons, notifications) reads `store.listOwnerEmails()` through `ownersFrom(store)`, also
  fail closed. The member pages that check the signed-in teammate's own admin rights
  (`giverAwards()` → `isKudosAdminPerson()`) read through their own session: row level security
  shows the table exactly when they're an admin (owner or role), so the answer is the same.
- **The report's owner column** uses `getOwnerEmails()` (passed in `ReportContext.owners`), not
  the admin's own session.
- **Demo mode's owner** is the fresh database's first placeholder, `owner-1@example.com`
  (`MemoryStore` starts with the three placeholders, as a fresh database does). The default demo
  user stays Maya (a member); `KUDOS_DEMO_USER_EMAIL=owner-1@example.com` signs in as the owner.
- **No owner test user for e2e** (`test/test-auth/sign-in.test.ts` pins that `{ user: "owner" }` is
  refused; adding one would widen test sign-in). `e2e/specs/owners.spec.ts` adds a test teammate's
  email to the throwaway table inside a test instead; the reset takes it out.
- **Commit identity**: commits use AutumnAvi's GitHub noreply address (no git identity was set up
  in this worktree, and the earlier commits' author email is on the blocked domain).
- **The check's address lengths** are in `scripts/personal-emails.ts` next to the hashes (it hashes
  windows of exactly those lengths around each `@`); the addresses themselves are never written.
- **For Avi: one digest stays in the check.** `scripts/personal-emails.ts` keeps the SHA-256 of the
  webmail address (the brief's design; the only way to catch that one, as no blocked domain covers
  it). A digest of a short address can be confirmed by guessing (Fable, review rounds 1 and 2); kept
  because the public repo's unchanged history already holds all three addresses in plain text. The
  two on the company domain lost their digests in round 1 (the domain rule finds them). Alternatives
  for Avi: drop the webmail rule, or move the digest into a CI secret he adds (a GitHub settings
  change this task may not make).
- **Merging**: CLAUDE.md rule 1 and the brief allow merging into `feat/kudos-phase1` once CI is
  green on the head and the review stack has passed; the full-stop skill's "never merge" yields to
  that project rule ("project rules win").
- **The test-mode lookalike** on the company domain became `e2e-admin@mail.example.com` (an
  example.com subdomain, which the test-email pattern must also refuse).
