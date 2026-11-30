# Kudos: QR code recognition: progress

Brief: `/workspace/kudos/qr-recognition-brief.md`. Branch `feat/kudos-qr-recognition` off
`origin/feat/kudos-phase1` @ `5ee417c` (the awards / challenges merge, PR #21; worktree
`/workspace/kudos-app-feat-kudos-qr-recognition-wt`). ONE PR into `feat/kudos-phase1`, never
`main`. Nothing is deployed, merged or migrated live; no real Supabase, Slack, Storage or Turnstile
call is made (tests use MemoryStore, PGlite, a throwaway Postgres on CI, fakes and a mocked fetch).
One migration, a repo file only: `20261130000300_kudos_qr_recognition.sql`. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`5ee417c` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-qr-recognition"] = false`
- [ ] 2. Migration, types, store (Supabase + Memory), pure rules (`src/lib/qr/*`: token, scope, limits, form token, escaping)
- [ ] 3. Branding settings + private `kudos-branding` bucket + live preview
- [ ] 4. QR codes admin + PNG / SVG + printable poster
- [ ] 5. Public `/q/[token]` page + picker API + submit (internal, external) + every abuse control
- [ ] 6. Moderation inbox + Slack moderator DMs + channel post
- [ ] 7. Feed / Feedback display + Analytics counts
- [ ] 8. Daily cron: prune rate events
- [ ] 9. README + CLAUDE.md + `.env.example`; lint, typecheck, test, build
- [ ] 10. Push; ONE PR into `feat/kudos-phase1`; CI green; self-check against the brief's Tests; fix gaps
- [ ] 11. Review stack (BIG: max 5 rounds, target 9/10)

## Decisions
- No TodoWrite tool in this harness: this file is the checklist (as in the surveys and awards builds).
- Migration file `20261130000300_kudos_qr_recognition.sql`: the newest on the base is `20261130000200`, so this sorts right after it.
