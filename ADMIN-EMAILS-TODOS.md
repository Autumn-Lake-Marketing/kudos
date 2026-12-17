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
- [ ] 1. Acceptance checklist in the PR description before coding (draft PR)
- [ ] 2. Owners from `public.admin_allowlist` (service role, per request, fail closed); every caller;
  unit tests
- [ ] 3. Init migration seeds `owner-1..3@example.com` placeholders; DB tests on the placeholders
- [ ] 4. README, `.env.example`, tests, TODO docs: no personal email; the new behaviour described
- [ ] 5. Screenshots: retake the 12 that showed the email in the header; look at every image and video
- [ ] 6. Repo-wide personal-email check in CI `checks` (fails on the base, passes on the head)
- [ ] 7. Verification guide (`.cursor/skills/verify-kudos/`): owners, open access, the check
- [ ] 8. Fleet build rule: checklist marked with proof, screenshots in the PR
- [ ] 9. Local checks, push, CI green (`checks` + `e2e`), "Before deploy on staging" in the PR
- [ ] 10. Review stack (security change: up to 5 rounds); merge into `feat/kudos-phase1` only when
  green and passed

## Decisions
