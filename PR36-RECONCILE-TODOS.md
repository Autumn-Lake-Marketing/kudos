# PR #36 on the Autumn Lake design: progress

Branch `feat/kudos-pr36-design-reconcile`, from `feat/kudos-avi-feedback` @ `dc9786a`, with
`feat/kudos-phase1` @ `81e641d` (design PR #37) merged in. Avi, December 23, 2026: "So let's work on that."
Not merged or deployed from here. No migration, no environment variable, no change to the price check.

## Acceptance checklist

| # | Check | Expected result | Result |
| --- | --- | --- | --- |
| 1 | PR #36's feedback still works | Every flow in `avi-feedback.spec.ts` passes after the merge: click feedback, premium previews and grid, gallery, private photo reuse, Requests rows, inline sending, focused orders, tracking | **PASS** CI run 51343412775 on `71a8487`: every test in `avi-feedback.spec.ts`, desktop and phone, as member, admin and rewards manager; new pictures and videos in `docs/screenshots/avi-feedback` |
| 2 | The design is on the pages PR #36 changed | Rewards, Premium gifts, a gift, Requests, one request, the Order queue and Admin > Overview use Sand, the design's cards, Figtree and Kudos purple, in light and dark | **PASS** `design-system.spec.ts` reads the canvas, card and font on Premium gifts, Requests and one request; `test/design-system.test.ts` allows no colour outside the tokens; every page looked at in light and dark (`member-rewards-dark`, `admin-overview`) |
| 3 | NumberFlow | The balance on Rewards and Premium gifts and the Overview counts roll once, without moving the page | **PASS** `design-system.spec.ts`: `/rewards`, `/rewards/premium-gifts`, `/admin/overview` and two more roll, layout shift 0, nothing rolls with reduced motion |
| 4 | CI | `checks` and `e2e` green on the head commit | **PASS** CI run 51343412775 on `71a8487`: `checks` (3,412 unit tests) and `e2e` (91 browser tests, compared with the new baselines). Run 51341571516 made the baselines and pictures. Later commits are docs only; their run is on the PR |
| 5 | Private order details | Order number and cost never reach a member's page or Slack message | **PASS** `avi-feedback.spec.ts` checks the member page and the fake Slack messages; pictures `member-tracking`, `member-link-only`; `test/order-form.test.ts` |

## Steps

1. [x] Fetch, merge `feat/kudos-phase1`, list the conflicts
2. [x] Resolve them so both sides survive
3. [x] Check no rule of either side was lost; look at every page in demo mode (light, dark, phone, tablet)
4. [x] Local checks: build, lint, typecheck, unit tests, `test:built`, personal-email check
5. [x] Push; new Rewards baseline and proof pictures from CI, each looked at
6. [x] CI `checks` and `e2e` green
7. [x] Bring PR #36 up to date without a force-push
8. [x] Review stack: at least two reviewers at 9 or higher, no open blocker
9. [x] Stop before merging

## Conflicts and how each was resolved

- **`src/app/globals.css`** (9 places). PR #36's layout, painted only with the design's tokens:
  - The Rewards header keeps the ribbon, the search and the balance in one banner. It uses the design's
    purple panel (`--accent-panel`, the Home balance card's) instead of its own gradient and peach.
  - Reward cards keep PR #36's order (brand above the name, points in purple) in the design's card:
    surface, hairline, 16px corners, shadow. Its see-through cards and the pastel tile colours are gone.
  - Requests, one request and the Order queue keep their layout; the approval banner, status steps and
    history use the design's surfaces, lines and radii.
  - The navigation progress bar and the rolling numbers were both added at the end of the file. Both stay,
    and the design's reduced-motion rule stays last so it covers the bar too.
  - Rules git merged by itself still used the old token names (`--brand`, `--hairline`, `--radius`), which
    no longer exist. All were moved to the new ones; `test/design-system.test.ts` would fail otherwise.
- **`src/components/shop/StoreParts.tsx`**: both imports; the breadcrumb shows progress and the balance rolls.
- **`vercel.json`**: both branches stay off, and this one too.
- **`e2e/__screenshots__/screenshots.spec.ts/rewards-store-member.png`**: made again in CI from the
  combined page, and looked at.
- Not a conflict: `StoreHome.tsx`'s ribbon had its own colours; it takes the banner's now. One browser
  test expected the old peach focus ring; it expects the banner's white now.

## Review

Round 1 on `71a8487`: Codex 9.5, Fable 9, Grok 9. All approve, no blocker. Fable's three nits: the CI run cited
above (fixed), no dark Rewards picture (added), and the "loading" outline being faint on the white My
redemptions button (left: the top bar, cursor and announcement still show it, and PR #36 had the same).
