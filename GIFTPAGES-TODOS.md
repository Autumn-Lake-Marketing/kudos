# Kudos: gift photos, product pages and Rewards sort / group: progress

Brief: `/workspace/kudos/gift-pages-brief.md`. Branch `feat/kudos-gift-pages` off
`origin/feat/kudos-phase1` @ `cd65f92` (worktree `/workspace/kudos-app-feat-kudos-gift-pages-wt`).
ONE PR into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged, uploaded or migrated
live; no real Supabase, Storage, Slack or Tremendous call is made (tests use MemoryStore and fakes).
The photos in `/workspace/kudos/gift-images/` are never committed. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`cd65f92` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-gift-pages"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Upload body limit: `experimental.serverActions.bodySizeLimit: "4mb"` in `next.config.ts` (the key for Next 16.4); one request carries at most `MAX_UPLOAD_BYTES_PER_REQUEST` (3.75 MB) of photos (`uploadBudgetProblem()` on the server, `PhotoFileInput` before the form is sent); the photo type is sniffed from the bytes (`checkImageUpload()`); the hint says "PNG, JPG or WebP, up to 2 MB each, 6 photos max.". Test: `test/upload-limit.test.ts` (a 1.5 MB photo and a 3-photo ~3 MB save succeed with their multipart body measured under 4 MB; 4 MB of photos refused before any upload; a fake image refused; the picker's checks)
- [ ] 3. Gallery admin: 6-photo cap, reorder, make cover, alt edit, placeholder removal + tests
- [ ] 4. Product page `/rewards/[id]` (`/prizes/[id]` redirects, gallery, sale badge, description + bullets, Redeem) + no-cost tests
- [ ] 5. Rewards `?sort=` and `?view=brand` grouping + tests
- [ ] 6. Super-admin import page `/admin/rewards/gift-shelf/import` (dry run, one gift per request, idempotent, checks) + tests
- [ ] 7. Starter shelf seed descriptions from `descriptions.json` (demo / MemoryStore)
- [ ] 8. `+1,,500` parse fix in `src/lib/kudos/parse.ts` (`POINTS_FORMAT_TEXT`) + the brief's cases
- [ ] 9. README + PR notes (licensing, post-merge import); lint, typecheck, test, build green; screenshots
- [ ] 10. Pushed; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 11. Self-check against the brief's Tests list; gaps fixed
- [ ] 12. Review stack (BIG: max 5 rounds, target 9/10); verdict recorded; table in the PR; stopped at ready-to-merge

## Decisions
- No TodoWrite tool in this harness: this file is the checklist.
- Storage: the recommended option, the existing private `kudos-prize-images` bucket and `prize_images` rows (no new bucket, no migration).
