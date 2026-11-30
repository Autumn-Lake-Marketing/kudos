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
- [x] 3. Branding: Admin > Settings > Branding (`/admin/settings/branding`, every admin; the sidebar's Settings group gains Branding): name, primary and accent colours (colour picker + `#rrggbb` text; normalized lowercase, the database checks it), logo upload (`saveBrandingAction`, `assertAdmin()`, the admin's own session; `checkLogo()` sniffs the bytes: PNG / JPEG / WebP up to 1 MB, SVG and anything else refused whatever the file claims; uploaded to the private `kudos-branding` bucket as `logo/<uuid>.<ext>` with the sniffed type; the old file removed once the settings point at the new one; "Remove the logo"). `BrandingEditor`: live preview (QR page header with logo and name, headline, a name chip, the button, a small code in the colours it prints in) and the contrast warning (`contrastWarnings()`: a light primary prints near-black codes and gets dark button text; an accent too close to the primary). The QR image builder `src/lib/qr/image.ts` (`brandedQrSvg()`, `qrCodeSvg()`, error correction H, logo square ≤ 20% of the width). Tests: `test/qr/branding.test.ts`; the nav test lights Branding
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
- One moderation table for both modes: `kudos_external_recognitions` holds every visitor note and a teammate's note from a moderated internal code (with `giver_id`; approving it makes the kudos, source `qr`, in the same transaction). The brief names the table; a second queue would duplicate the moderation pipeline.
- A WebP logo can't be drawn into the PNG download (the PNG renderer, next/og, draws PNG and JPEG only; checked by rendering both): the SVG download, poster and public page show it; the PNG shows the brand name's first letter in the logo square. The Branding page says so when a WebP logo is picked.
- Branding is for every admin (the brief: "Admin > Settings > Branding (admins)"); the settings row's admin update policy already allows it.
