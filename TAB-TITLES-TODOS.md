# Kudos: browser tab titles: progress

Branch `feat/kudos-tab-titles` off `origin/feat/kudos-phase1` @ `8ded906` (worktree
`/workspace/kudos-app-feat-kudos-tab-titles-wt`). ONE small PR into `feat/kudos-phase1`, never
`main`. No migrations, deploys, live database or Slack calls; `vercel.json`
`git.deploymentEnabled["feat/kudos-tab-titles"] = false` like every other feature branch. One self-review
pass, no review stack (Avi: skip it). Ticked after every step.

Every tab reads `Kudos – <Page>` (en dash with spaces); the home page is just `Kudos`.

## Steps
- [x] 1. Inventory every `page.tsx` route and its current title (below); this checklist; `vercel.json` entry
- [x] 2. Root template (`{ default: "Kudos", template: "Kudos – %s" }`, `ROOT_TITLE` in `src/lib/meta/titles.ts`) + home default (the home page sets no title)
- [x] 3. Per-page / per-segment titles everywhere: 54 static `metadata` titles, 8 `generateMetadata` (7 admin detail pages through `adminTitleFrom()`, `/rewards/[id]` through `memberTitleFrom()`, `src/lib/meta/page-titles.ts`; both gate on the page's own check, then `titleFrom()` falls back to the generic label), the admin layout's `ADMIN_TITLE` template, `/admin` itself `Admin · Analytics`, and a root `not-found.tsx` (Next's own 404 view, unchanged, titled `Page not found`). Checked in `next dev` demo mode (in-memory store): all 64 routes + the 404 as a super admin, and the admin detail pages as a member (redirected; generic label only, no names in the response)
- [x] 4. Coverage test (walks `src/app`) + template test: `test/tab-titles.test.ts` (15): the template through Next's own `resolveTitle()` (en dash, home = `Kudos`, admin prefix, `/admin` itself); `titleFrom()` (tidy, fallbacks, a failed read, Next's redirect passes through); the walk (every page except home has a title source, own or the nearest layout; every page names itself; home sets none; the 404 is titled; no title repeats the `Kudos – ` prefix or `Admin · `; dynamic titles only through `adminTitleFrom()` / `memberTitleFrom()`, public pages static); the real `generateMetadata` of three pages as an owner, a member and a visitor. Mutation-checked: a page without a title, the admin gate removed, a home title and a hyphen each fail it
- [x] 5. lint + typecheck + test + build locally (2486 passed, 46 need the CI Postgres); pushed; ONE PR into `feat/kudos-phase1`: https://github.com/Autumn-Lake-Marketing/kudos/pull/24; CI on the PR
- [x] 6. One self-review of the diff (titles match the headings, no private data in public titles, no behavior change beyond the tab text). Fixed: the `ADMIN_TITLE` and `titleFrom()` comments (every page, redirects too, has its own title; a 404 is titled from the layouts and `not-found.tsx`); a `CLAUDE.md` convention line so new pages keep the rule; the PR notes the one extra read per detail page. Route → title table in the PR body

## Inventory (step 1)
64 `page.tsx` files: 19 member / public, 45 admin. Before this branch every page showed `Kudos` (the
root layout's plain `title`), except `/q/[token]`, which showed `Recognize someone` (no prefix).
There's no `not-found.tsx`, `error.tsx` or `global-error.tsx`: Next's built-in ones are used.
"Planned" is the page's part of the tab (admin pages get `Admin · ` in front, see Decisions).

### Member and public
| Route | Current | Planned | Kind |
| --- | --- | --- | --- |
| `/` | Kudos | (none: `Kudos`) | home |
| (any 404) | Kudos | Page not found (new `src/app/not-found.tsx`) | 404 |
| `/login` | Kudos | Sign in | public |
| `/not-allowed` | Kudos | Admins only | public |
| `/q/[token]` | Recognize someone | Recognize someone (static, never the code's details) | public |
| `/feedback` | Kudos | Feedback | |
| `/feedback/surveys/[roundId]` | Kudos | Survey (static: the page checks the invite) | dynamic |
| `/leaderboard` | Kudos | Leaderboard | |
| `/awards/give` | Kudos | Give an award | |
| `/challenges` | Kudos | Challenges | |
| `/challenges/[id]` | Kudos | Challenge (static: the page checks the audience) | dynamic |
| `/me/celebrations` | Kudos | Celebrations | |
| `/rewards` | Kudos | Rewards | |
| `/rewards/[id]` | Kudos | the reward's name, else Reward | dynamic |
| `/rewards/history` | Kudos | My redemptions | |
| `/prizes` | Kudos | Rewards (same view as `/rewards`) | old URL |
| `/prizes/[id]` | Kudos | Reward (308 to `/rewards/[id]`) | redirect |
| `/prizes/[id]/checkout` | Kudos | Checkout | dynamic |
| `/redemptions` | Kudos | My redemptions (same view as `/rewards/history`) | old URL |
| `/redemptions/[id]` | Kudos | Redemption (static: the page checks whose it is) | dynamic |

### Admin (`Kudos – Admin · <Page>`)
| Route | Current | Planned | Kind |
| --- | --- | --- | --- |
| `/admin` | Kudos | Admin · Analytics (spelled out: the layout's own segment) | |
| `/admin/approvals` | Kudos | Approvals | |
| `/admin/people` | Kudos | People | |
| `/admin/people/groups` | Kudos | Groups | |
| `/admin/points` | Kudos | Points | |
| `/admin/prizes` | Kudos | Prizes | |
| `/admin/prizes/new` | Kudos | Add a prize | |
| `/admin/prizes/[id]` | Kudos | the prize's name, else Prize | dynamic |
| `/admin/recognition` | Kudos | Recognition | redirect |
| `/admin/recognition/awards` | Kudos | Spot awards | |
| `/admin/recognition/awards/new` | Kudos | New award | |
| `/admin/recognition/awards/[id]` | Kudos | the award's name, else Spot award | dynamic |
| `/admin/recognition/celebrations` | Kudos | Celebrations | |
| `/admin/recognition/challenges` | Kudos | Challenges | |
| `/admin/recognition/challenges/new` | Kudos | New challenge | |
| `/admin/recognition/challenges/[id]` | Kudos | the challenge's title, else Challenge | dynamic |
| `/admin/recognition/claims` | Kudos | Challenge claims | |
| `/admin/recognition/claims/[id]` | Kudos | Challenge claim (static: no person's name) | dynamic |
| `/admin/recognition/kudos-types` | Kudos | Kudos types | |
| `/admin/recognition/kudos-types/new` | Kudos | Add a card | |
| `/admin/recognition/kudos-types/[id]` | Kudos | the type's title, else Kudos type | dynamic |
| `/admin/recognition/qr-codes` | Kudos | QR codes | |
| `/admin/recognition/qr-codes/new` | Kudos | New QR code | |
| `/admin/recognition/qr-codes/[id]` | Kudos | the code's label, else QR code | dynamic |
| `/admin/recognition/qr-codes/[id]/poster` | Kudos | QR poster | dynamic |
| `/admin/recognition/qr-inbox` | Kudos | QR inbox | |
| `/admin/redemptions` | Kudos | Redemptions | |
| `/admin/redemptions/[id]` | Kudos | Redemption | dynamic |
| `/admin/rewards` | Kudos | Rewards | redirect |
| `/admin/rewards/direct-gifts` | Kudos | Direct gifts | |
| `/admin/rewards/gift-shelf` | Kudos | Gift shelf | |
| `/admin/rewards/gift-shelf/import` | Kudos | Import gift photos | |
| `/admin/rewards/gift-shelf/[id]` | Kudos | the gift's name, else Gift | dynamic |
| `/admin/rewards/orders` | Kudos | Order queue | |
| `/admin/rewards/reports` | Kudos | Spend report | |
| `/admin/settings` | Kudos | Settings | |
| `/admin/settings/branding` | Kudos | Branding | |
| `/admin/settings/giving` | Kudos | Point giving | redirect |
| `/admin/surveys` | Kudos | Surveys | |
| `/admin/surveys/new` | Kudos | New survey | |
| `/admin/surveys/[id]` | Kudos | the survey's title, else Survey | dynamic |
| `/admin/surveys/[id]/results` | Kudos | Survey results | dynamic |
| `/admin/templates` | Kudos | Message templates | |
| `/admin/test-mode` | Kudos | Test mode | |
| `/admin/values` | Kudos | Message templates | redirect |

## Decisions
- No TodoWrite tool in this harness: this file is the checklist (as in earlier builds).
- Admin convention: `Kudos – Admin · <Page>`. Members and admins share page names (Challenges,
  Celebrations, Rewards), so the prefix tells an admin's two tabs apart. It's the admin layout's
  template (`ADMIN_TITLE`); Next applies a layout's template only below its own segment, so
  `/admin` itself spells out `Admin · Analytics`.
- Page names follow each page's own heading; `/admin/people/groups` is `Groups` (its heading is the
  shared `People`). Old URLs (`/prizes`, `/redemptions`) are titled like the page they show, and
  redirect-only pages get a title too (one rule for every page; it's never seen).
- Dynamic names only where the heading is an item's name and the page is admin-only or the shop:
  read again in `generateMetadata` only after the page's own check passes (`isAdminUser()` /
  signed in), because metadata can run before the layout's redirect. Anyone else, a missing item,
  a blank name or a failed read gets the generic label. A page that ends in `notFound()` is titled
  from the layouts and `not-found.tsx` only, never its `generateMetadata`.
- Static labels where the heading names a person (`Challenge claim`) or the page checks an invite,
  audience or ownership (member challenge, survey answer, redemption), plus the QR poster, survey
  results and admin redemption: no second copy of those checks.
- Public pages (`/q/[token]`, `/login`, `/not-allowed`) are static: never a code's headline, brand,
  label or a person.
- 404: the app had no `not-found.tsx`, so every 404 showed the root's plain `Kudos`. The new root
  `not-found.tsx` renders Next's own built-in 404 view (`next/dist/client/components/builtin/not-found`)
  unchanged and only adds the title (under `/admin`: `Kudos – Admin · Page not found`). It's an
  internal Next path: an upgrade that moves it fails the build, so CI catches it.
- Error screens: none added. The app has no `error.tsx` / `global-error.tsx`, and adding one would
  change what an error shows (an error boundary with a retry); Next's built-in error screen keeps
  its own title.
- Out of scope but needed for a green CI: `test/shop-sort.test.ts` ("sorts every tab … sale points
  count") failed on the untouched base too (checked on a `git archive` of `8ded906`). The page reads the
  real clock and the starter shelf's sale ended 2026-12-01, so since Dec 2 the sale no longer counted.
  Its member-page block now pins `Date` to the file's own `NOW` (2026-11-29), like
  `admin-templates` and `analytics-ranges` do. Same assertions, nothing weakened.
- Cost: each of the 8 named detail pages does one extra read for its tab (plus the admin check on
  admin pages). Metadata streams alongside the page, so it isn't on the page's critical path; it
  wasn't worth refactoring the pages to share their reads.
