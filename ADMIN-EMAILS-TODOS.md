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
- [ ] 5. Screenshots: retake the 12 that showed the email in the header; look at every image and video
- [x] 6. Repo-wide personal-email check in CI `checks` (fails on the base, passes on the head)
- [x] 7. Verification guide (`.cursor/skills/verify-kudos/`): owners, open access, the check
- [ ] 8. Fleet build rule: checklist marked with proof, screenshots in the PR
- [ ] 9. Local checks, push, CI green (`checks` + `e2e`), "Before deploy on staging" in the PR
- [ ] 10. Review stack (security change: up to 5 rounds); merge into `feat/kudos-phase1` only when
  green and passed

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
- **The test-mode lookalike** on the company domain became `e2e-admin@mail.example.com` (an
  example.com subdomain, which the test-email pattern must also refuse).
