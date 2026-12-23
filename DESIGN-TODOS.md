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
| 1 | Guide in the repo | `docs/DESIGN.md` is byte-for-byte the approved v1 | |
| 2 | Pointers | "Design system" section in `CLAUDE.md` and `AGENTS.md`, pointing at `docs/DESIGN.md`, with the provisional accent line (never "approved") | |
| 3 | Figtree | Self-hosted, loaded and applied on member and admin pages; no request to a Google host in the browser | |
| 4 | Tokens | Colours, radii, shadows and fonts come from tokens in `globals.css`; no raw palette classes | |
| 5 | Accent | Kudos purple `#5B45C9` in light, `#9085E9` in dark; only accent tokens differ from the guide | |
| 6 | Contrast | Text 4.5:1 or better and control borders 3:1 or better in both themes, checked by a test | |
| 7 | Canvas and surfaces | Sand canvas, warm cards, hairlines, 20 / 16 px radii, card shadow, in light; warm dark equivalents | |
| 8 | Type scale | h1 24-26 px / 800, card titles 16 px / 800, body 15 px, captions 12-13 px, tabular numbers | |
| 9 | Buttons | 40 px (34 small), 12 px radius (11 small), 700; primary, outline, ghost, danger states | |
| 10 | Forms | 42 px fields, 12 px radius, 3:1 border, accent focus ring and halo; labels and errors as they were | |
| 11 | Tables | 12 px / 700 muted header, hairline rows, hover wash, right-aligned tabular numbers; no sideways page scroll | |
| 12 | Tabs, badges, empty states | Soft track with a raised active pill; 24 px status pills in the shared status colours; dashed empty panels | |
| 13 | Dialogs and toasts | The site has neither (checked); floating surfaces it does have (menu drawer, chart tooltip) use the tokens | |
| 14 | Focus | A visible 2 px accent ring, 2 px offset, on every keyboard-focusable control | |
| 15 | NumberFlow rolls | Points balances, allowance left, home counts, admin overview counts and stat tiles roll on load, and when the value changes | |
| 16 | NumberFlow is safe | Reduced motion shows the final value with no rolling; the real text is always in the page for screen readers; no layout shift; no hydration warning | |
| 17 | NumberFlow loads only where used | Pages with no rolling number don't get its code | |
| 18 | Tab titles | `Kudos – Page`, Home is `Kudos` | |
| 19 | Dark theme | Every restyled piece reads well in dark | |
| 20 | Phone | Home at 390 px: no sideways scroll, menu drawer works | |
| 21 | Sign in | Test sign-in, refused and signed-out paths as before (`sign-in.spec.ts`) | |
| 22 | Give kudos | Saves once, points move once (`give-kudos.spec.ts`) | |
| 23 | Rewards store and premium gifts | Browse, redeem, stock and balance as before (`redeem.spec.ts`, `staff.spec.ts`) | |
| 24 | Requests and admin pages | Approve, Mark redeemed, access by role as before (`admin-*.spec.ts`, `launch-admin.spec.ts`, `coach-scheduled.spec.ts`) | |
| 25 | Screenshot baselines | Each changed baseline looked at (old / new / diff) and explained in the PR | |
| 26 | Checks | Lint, typecheck, unit tests, build, `test:built`; CI `checks` and `e2e` green on the head commit | |

## Steps
- [x] 0. Read the guide, the Dropbox Rebuild pilot (PR #38), the verify skill, `globals.css`
- [ ] 1. BEFORE pictures from the unchanged app (`e2e/specs/design-shots.spec.ts`, run in CI)
- [ ] 2. Guide, pointers, Figtree, tokens
- [ ] 3. Components restyled
- [ ] 4. NumberFlow
- [ ] 5. Tests, baselines, AFTER pictures
- [ ] 6. Draft PR, CI green
