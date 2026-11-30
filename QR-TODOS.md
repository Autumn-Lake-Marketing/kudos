# Kudos: QR code recognition: progress

Brief: `/workspace/kudos/qr-recognition-brief.md`. Branch `feat/kudos-qr-recognition` off
`origin/feat/kudos-phase1` @ `5ee417c` (the awards / challenges merge, PR #21; worktree
`/workspace/kudos-app-feat-kudos-qr-recognition-wt`). ONE PR into `feat/kudos-phase1`, never
`main`. Nothing is deployed, merged or migrated live; no real Supabase, Slack, Storage or Turnstile
call is made (tests use MemoryStore, PGlite, a throwaway Postgres on CI, fakes and a mocked fetch).
One migration, a repo file only: `20261130000300_kudos_qr_recognition.sql`. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`5ee417c` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-qr-recognition"] = false`
- [x] 2. Migration `20261130000300_kudos_qr_recognition.sql` (additive; `kudos_*` objects only; `kudos.source` check replaced by name to add `qr`; settings `brand_name` / `brand_logo_path` / `brand_primary` / `brand_accent` (checked `#rrggbb`, logo path `logo/<uuid>.<png|jpg|webp>`) and `last_qr_date`): tables `kudos_qr_codes` (+ `_groups`, `_people`; external always moderated by a check), `kudos_external_recognitions` (+ `kudos_external_recipients`; what was sent never changes, decided once, a guard trigger), `kudos_qr_rate_events`, `kudos_qr_admin_messages`; the private `kudos-branding` bucket (1 MB; png / jpeg / webp; admins write and read). Functions: `kudos_save_qr_code()` / `kudos_rotate_qr_code()` / `kudos_set_qr_code_active()` (admins), `kudos_qr_take()` (all-or-nothing counters, advisory locks), `kudos_qr_prune_rate_events()`, `kudos_qr_submit()` (service role; code `for share`; repeat key; 24 h spam block; scope; caps; links; control characters; unmoderated internal = `create_kudos_once()` source `qr`, no points), `kudos_qr_moderate()` (row lock, `acted:false`, approve of a teammate's note = one kudos, no self-moderation), `kudos_qr_set_post()` (once), `kudos_visitor_recognitions()` (members: names, org, message only), `kudos_qr_slack_safe()` / `kudos_qr_link_count()` (mirror `src/lib/qr/text.ts`). RLS: no anon anywhere; admins read codes and the queue; members only through the function. Types, store interface, `SupabaseStore`, `MemoryStore` (mirror). Pure rules in `src/lib/qr/`: `text.ts`, `form-token.ts`, `limits.ts`, `scope.ts`, `brand.ts`, `logo.ts`, `token.ts`, `codes.ts`. Tests: `test/db/qr-recognition.test.ts` (31, PGlite), `test/qr/rules.test.ts`, `test/qr/memory-store.test.ts`; the migration-order tests and `test/db/tables.ts` accept the new file last. Library: `qrcode` 1.5.4 (MIT)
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
