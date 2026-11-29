# Kudos: gift photos, product pages and Rewards sort / group: progress

Brief: `/workspace/kudos/gift-pages-brief.md`. Branch `feat/kudos-gift-pages` off
`origin/feat/kudos-phase1` @ `cd65f92` (worktree `/workspace/kudos-app-feat-kudos-gift-pages-wt`).
ONE PR into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged, uploaded or migrated
live; no real Supabase, Storage, Slack or Tremendous call is made (tests use MemoryStore and fakes).
The photos in `/workspace/kudos/gift-images/` are never committed. Ticked after every step.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`cd65f92` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-gift-pages"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Upload body limit: `experimental.serverActions.bodySizeLimit: "4mb"` in `next.config.ts` (the key for Next 16.4); one request carries at most `MAX_UPLOAD_BYTES_PER_REQUEST` (3.75 MB) of photos (`uploadBudgetProblem()` on the server, `PhotoFileInput` before the form is sent); the photo type is sniffed from the bytes (`checkImageUpload()`); the hint says "PNG, JPG or WebP, up to 2 MB each, 6 photos max.". Test: `test/upload-limit.test.ts` (a 1.5 MB photo and a 3-photo ~3 MB save succeed with their multipart body measured under 4 MB; 4 MB of photos refused before any upload; a fake image refused; the picker's checks)
- [x] 3. Gallery admin on `/admin/prizes/[id]` ("Photos N of 6"): `MAX_IMAGES_PER_PRIZE = 6` (existing + new, the placeholder doesn't count) in the save action and the new `addPrizePhotoAction` (one photo per request, `PhotoUploader`); drag to reorder (`SortablePhotoList`, the @dnd-kit pattern of `SortablePrizeList`) → `reorderPrizeImagesAction(prizeId, ids)`; Move up / Move down / Make cover forms (`movePrizeImageAction`); a description per photo (`savePrizeImageAltAction`); Remove scoped to its prize, its file deleted unless a copy still uses it. All `assertAdmin()` + the admin's RLS store. Store: `reorderPrizeImages()` (fails closed unless the ids are exactly the prize's photos, then 0..n-1), `setPrizeImageAlt()`, `removePrizeImages()`, `addPrizeImages()`, `removeUnusedPrizeImageObjects()` in both stores. The first real photo removes the starter shelf's placeholder (`dropPlaceholderPhotos()`). Gift shelf list and item page show "N of 6 photos" with the cover. Tests: `test/gallery-admin.test.ts` (sniffing, cap, order helpers, placeholder via both paths, cap via both paths, reorder refusing another prize's / missing / repeated ids, cover / up / down, alt only on its own prize, remove scoped and file kept for a copy, members / signed out / lookalikes refused with nothing changed, a regular admin allowed, both pages, the Supabase store writes on the fake client); `test/fake-supabase.ts` gained a small Storage fake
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
- Reorder without a migration: `reorderPrizeImages()` checks the whole set first, then writes each photo's `sort_order` with `prize_id` in the filter (so a photo removed meanwhile is never written back, which a one-statement upsert could do). A half-applied order (a failed request mid-way) only shuffles the gallery; saving again fixes it. A transactional SQL function would need a live migration, which this brief rules out.
- Admin photo uploads: the edit page's gallery sends one photo per request; the new-prize wizard keeps its file input (≤ 4 files, ≤ 3.75 MB in all, checked before sending and on the server).
- Storage: the recommended option, the existing private `kudos-prize-images` bucket and `prize_images` rows (no new bucket, no migration).
