# Autumn Lake design system + NumberFlow: progress

Branch `feat/kudos-design-system` off `origin/feat/kudos-phase1` @ `a243940`. A **draft** PR into
`feat/kudos-phase1`: not merged or deployed from here, waiting on Avi's look at the before / after
pictures. Independent of PR #36 (`feat/kudos-avi-feedback`). `vercel.json`
`git.deploymentEnabled["feat/kudos-design-system"] = false` from the first push. Kept moderate: a
restyle of the components we have, no behaviour, data, permission, points, Slack or routing change.

## Acceptance checklist
Written before any code. Marked PASS / FAIL with evidence at the end.

| # | Check | Expected result | Result |
| --- | --- | --- | --- |
| 1 | Guide in the repo | `docs/DESIGN.md` is byte-for-byte the approved v1 | **PASS** `cmp` with the source: identical; `test/design-system.test.ts` pins its SHA-256 |
| 2 | Pointers | "Design system" section in `CLAUDE.md` and `AGENTS.md`, pointing at `docs/DESIGN.md`, with the provisional accent line (never "approved") | **PASS** Both files; same test |
| 3 | Figtree | Self-hosted, loaded and applied on member and admin pages; no request to a Google host in the browser | **PASS** `next/font` (`src/app/fonts.ts`); `design-system.spec.ts` on `/`, `/rewards`, `/admin/overview`, `/admin/points`: Figtree loaded and applied, no request to Google |
| 4 | Tokens | Colours, radii, shadows and fonts come from tokens in `globals.css`; no raw palette classes | **PASS** Same test: no colour value below the token blocks, no undefined token. No Tailwind here, so no palette classes. Exceptions are data, listed under Left alone |
| 5 | Accent | Kudos purple `#5B45C9` in light, `#9085E9` in dark; only accent tokens differ from the guide | **PASS** `design-system.spec.ts` reads the computed button colour in both themes |
| 6 | Contrast | Text 4.5:1 or better and control borders 3:1 or better in both themes, checked by a test | **PASS** `test/design-system.test.ts`, both themes: text on every surface and wash, pills, buttons, placeholders, borders, focus ring, chart bars |
| 7 | Canvas and surfaces | Sand canvas, warm cards, hairlines, 20 / 16 px radii, card shadow, in light; warm dark equivalents | **PASS** `docs/screenshots/design-system`, before / after |
| 8 | Type scale | h1 24-26 px / 800, card titles 16 px / 800, body 15 px, captions 12-13 px, tabular numbers | **PASS** Pictures. h1 26 px, card titles 16 px (store sections 18 px), balance 34 px |
| 9 | Buttons | 40 px (34 small), 12 px radius (11 small), 700; primary, outline, ghost, danger states | **PASS** Pictures; `globals.css` "Buttons and forms" |
| 10 | Forms | 42 px fields, 12 px radius, 3:1 border, accent focus ring and halo; labels and errors as they were | **PASS** Pictures `checkout`, `give-kudos-award`, `celebrations`, `admin-settings`; labels and markup unchanged |
| 11 | Tables | 12 px / 700 muted header, hairline rows, hover wash, right-aligned tabular numbers; no sideways page scroll | **PASS** Pictures `admin-requests`, `admin-points`. Admin > Points and Settings scrolled sideways on a phone before; they don't now (`design-system.spec.ts`, 10 pages at 390 px) |
| 12 | Tabs, badges, empty states | Soft track with a raised active pill; 24 px status pills in the shared status colours; dashed empty panels | **PASS** Pictures `admin-analytics`, `points-leaderboard`, `my-redemptions`; empty panels looked at on Feedback and Kudos Coach |
| 13 | Dialogs and toasts | The site has neither (checked); floating surfaces it does have (menu drawer, chart tooltip) use the tokens | **PASS** Searched `src`: no dialog or toast component. Menu drawer and chart tooltip restyled |
| 14 | Focus | A visible 2 px accent ring, 2 px offset, on every keyboard-focusable control | **PASS** `design-system.spec.ts` tabs to a button and reads its outline; one global rule |
| 15 | NumberFlow rolls | Points balances, allowance left, home counts, admin overview counts and stat tiles roll on load, and when the value changes | **PASS** `design-system.spec.ts` counts every number that rolled on four pages; `test/rolling-number-roll.test.ts` for a changed value; `after/numberflow-roll.gif` |
| 16 | NumberFlow is safe | Reduced motion shows the final value with no rolling; the real text is always in the page for screen readers; no layout shift; no hydration warning | **PASS** Same spec: layout shift 0 around the numbers, no console error or hydration message, nothing rolls with reduced motion, only the real text left afterwards |
| 17 | NumberFlow loads only where used | Pages with no rolling number don't get its code | **PASS** `design-system.spec.ts`: `/me/celebrations` doesn't download it, `/` does |
| 18 | Tab titles | `Kudos – Page`, Home is `Kudos` | **PASS** Already in place; `test/tab-titles.test.ts` and `test:built` pass |
| 19 | Dark theme | Every restyled piece reads well in dark | **PASS** Pictures `*-dark`; Redemptions, Points, Settings, a reward and Give an award looked at in demo mode |
| 20 | Phone | Home at 390 px: no sideways scroll, menu drawer works | **PASS** Picture `member-home-mobile`; no sideways scroll in the spec; drawer looked at in demo mode |
| 21 | Sign in | Test sign-in, refused and signed-out paths as before (`sign-in.spec.ts`) | **PASS** `sign-in.spec.ts` |
| 22 | Give kudos | Saves once, points move once (`give-kudos.spec.ts`) | **PASS** `give-kudos.spec.ts` |
| 23 | Rewards store and premium gifts | Browse, redeem, stock and balance as before (`redeem.spec.ts`, `staff.spec.ts`) | **PASS** `redeem.spec.ts`, `staff.spec.ts` |
| 24 | Requests and admin pages | Approve, Mark redeemed, access by role as before (`admin-*.spec.ts`, `launch-admin.spec.ts`, `coach-scheduled.spec.ts`) | **PASS** `admin-overview`, `admin-redemptions`, `launch-admin`, `coach-scheduled`, `owners` specs |
| 25 | Screenshot baselines | Each changed baseline looked at (old / new / diff) and explained in the PR | **PASS** All three changed, each compared old / new: same content and order, only styling (see the PR) |
| 26 | Checks | Lint, typecheck, unit tests, build, `test:built`; CI `checks` and `e2e` green on the head commit | **PASS** Locally: lint, typecheck, 3,334 unit tests, build, `test:built`. CI: `checks` and `e2e` green on the app code (run 51277463931); the head commit's checks are on the PR |

## Steps
- [x] 0. Read the guide, the Dropbox Rebuild pilot (PR #38), the verify skill, `globals.css`
- [x] 1. BEFORE pictures from the unchanged app (`e2e/specs/design-shots.spec.ts`, run in CI)
- [x] 2. Guide, pointers, Figtree, tokens
- [x] 3. Components restyled
- [x] 4. NumberFlow
- [x] 5. Tests, baselines, AFTER pictures
- [x] 6. Draft PR; its checks are the word on the head commit

## Decisions
1. **Accent.** Kudos purple stays, provisionally: Avi hasn't approved the exception. Links and focus in
   dark use a lighter purple (`#b0a8f3`), because `#9085e9` text is under 4.5:1 on the inner tiles.
2. **Charts and meters** use the accent as series 1 (they were blue), as the guide does with its own.
3. **Rolling numbers.** The final number would flash before rolling from 0, so the stylesheet keeps it
   unseen for at most 1.2 s until the script starts; if the script is late or missing it just appears.
   The digits are removed after the roll, so find, copy and tests see one number.
4. **Rolled:** balances, allowance left, stat tiles, Admin > Overview counts, eNPS. **Not rolled:**
   leaderboard rows, challenge lists, table cells, badges.

## Left alone, to keep it moderate
- No Radix / shadcn, Tailwind, lucide, sonner or bottom tab bar: the hand-built components and the
  phone's menu drawer stay, and so do emoji and text arrows.
- The guide's dark theme isn't written yet; the warm dark values follow the Dropbox Rebuild pilot.
- Kudos card colours, an organisation's QR brand colours and seeded pictures are data. Email templates
  and Slack messages don't use the site's stylesheet.
- Loading skeletons: the app has no loading screens today; adding them is a behaviour change.
- Older pictures elsewhere in `docs/screenshots` show the old look.
