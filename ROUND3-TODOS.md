# Round 3 polish: home balance, analytics ranges + chart, Tremendous catalog picker, "Mark redeemed": progress

TodoWrite isn't available in this session, so progress is tracked here and updated after every
step. Brief: `/workspace/kudos/round3-brief.md`. Branch `feat/kudos-round3-polish` off
`origin/feat/kudos-phase1` (`d501ecd`, PR #5 merged); the PR goes into `feat/kudos-phase1`, never `main`.

- [x] 1. Setup: worktree `/workspace/kudos-app-feat-kudos-round3-polish-wt` on `feat/kudos-round3-polish` at `d501ecd`; `vercel.json` `git.deploymentEnabled["feat/kudos-round3-polish"] = false` (checked in `test/docs.test.ts`); baseline `npm test` green (701); checklist added
- [x] 2. Home page balance: pure `src/lib/home/feed.ts` (`shownCount()` for `?feed=` / `?received=` / `?given=`, `listWindow()`, `showMoreHref()`); the team feed starts at 8 and "Show more" adds 8 (cap 120; fetches one extra to know there's more); "Kudos you received" / "Kudos you gave" start at 3 each with their own "Show more" (+5, cap 50). "Show more" is a plain link (`scroll={false}`, so the page stays put; without JavaScript it jumps to the first new item via `#feed-9`), with hidden text naming the list. Layout: `.home-columns` grid, your kudos (2fr) beside the wider feed (3fr) from 720px; below that one column, your cards first, the three counts side by side. `StickySide` (client) keeps the side column in view from 900px, only while it fits in the window. Mobile overflow fixed at 320px (header user area wraps; grids use `min(…, 100%)`). Visual check (demo mode, headless Chrome at 1280 / 800 / 375 / 320): columns end within a few pixels of each other at 1280; no horizontal scroll at any width. Check: `test/home-feed.test.ts` (12), `test/sticky-side.test.ts` (3, jsdom); all 716 tests, lint and typecheck green
- [x] 3. Admin Analytics: pure `src/lib/analytics/ranges.ts` (`RANGES` Last 4 weeks / 3 / 6 / 12 months with ids `4w` `3m` `6m` `12m`, default `3m`; `parseRange()` takes `?range=` or an old `?weeks=N` (4 → 4w, 8 and 12 → 3m, 26 → 6m, more → 12m); `rangeWeeks()` = the week containing today minus N calendar months (new `addMonths()` in `zoned.ts`, clamped to month ends) up to the current week, in `KUDOS_TIMEZONE`; `kudosCsvFilename()` → `kudos-last-6-months-2026-11-15.csv`). Page: range links `/admin?range=6m`, stat notes "Last 6 months" / "With kudos, last 6 months", "Average per week" over the weeks actually in range, "Export CSV (last 6 months)" → `/admin/export?range=6m` (route takes `range` or legacy `weeks`; no param = everything). Chart: pure `src/lib/analytics/axis.ts` (`axisLabels()`: every week up to 8 columns, else month labels at each month's first week ("Sep", "Jan 2027"), every k-th month when they'd touch; `weekAxis()`; `chartSummary()`); `ColumnChart` measures its real width (ResizeObserver) so text stays 11px and labels fit; full date in every bar's `<title>` + aria-label; a hidden text summary via `aria-describedby`; value labels skip the latest bar when it'd touch the peak's; subtitle names the dates ("May 10, 2026 to Nov 21, 2026"). Phone: ranges 2 × 2, By person table scrolls in its card. Visual check (headless Chrome): 4w / 6m / 12m at 1280, 12m at 375, 6m at 320, no overlap, no horizontal scroll. Check: `test/analytics-ranges.test.ts` (36: parsing, legacy weeks, month spans + timezone, label thinning for 3m/6m/12m at 200–1000px, CSV filename, page + export route); all 751 tests, lint and typecheck green
- [ ] 4. Tremendous catalog picker (GET /products, server-side key, cache + refresh, search, category filter, logos, sku amounts); raw product ID only under "Advanced"
- [ ] 5. "Mark redeemed" + "This needs to be done manually." for manual prizes; consistent status wording; gift cards stay automatic; apparel untouched
- [ ] 6. lint, typecheck, test, build green; README / CLAUDE.md updated; grep for secrets, "Matter", "Feedback Friday", "26 weeks"
- [ ] 7. Push; ONE PR into `feat/kudos-phase1`; CI green

## Decisions

(Ambiguities resolved with the simplest choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches.
- **Home layout: a grid plus capped lists, with a side column that sticks only when it fits.**
  Capping every list (feed 8, yours 3 + 3) is what makes the two columns end at about the same
  height. A plain CSS `position: sticky` side column would hide its own bottom whenever it's taller
  than the window (and an inner scrollbar cut it off even with room to spare, which I tried and
  dropped), so a tiny client component turns sticky on only when the column fits; without
  JavaScript it's a normal column. "Show more" is a link with the count in the URL (`?feed=16`),
  not a client fetch: it works without JavaScript, survives a reload, and needs no new API.
- **Analytics default is "Last 3 months"** (the old default was 8 weeks; 3 months is the brief's
  first choice and shows at least as much). Old links map to the smallest range that still covers
  them, so `?weeks=8` opens 3 months, not 4 weeks: an old link never shows less than it used to.
  Old CSV links with more than 26 weeks get 12 months (the UI never made those).
- **Weekly bars for every range, months on the axis.** 6 and 12 months stay weekly (27 and 54
  bars) rather than monthly: month buckets would start and end with part-months (the range starts on
  a Sunday) and "Average per week", the table and the CSV are all per week. Long ranges label the
  first week of each month ("Sep", "Jan 2027"), and skip months evenly when even those would touch
  (e.g. Feb / May / Aug / Nov at 12 months on a phone). The axis starts at the range start (the
  subtitle says the exact dates) rather than at the first week with data.
