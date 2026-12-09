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
- [ ] 3. Per-page / per-segment titles everywhere
- [ ] 4. Coverage test (walks `src/app`) + template test
- [ ] 5. lint + typecheck + test + build locally; push; ONE PR into `feat/kudos-phase1`; CI green
- [ ] 6. One self-review of the diff; route → title table in the PR body; report

## Inventory (step 1)
64 `page.tsx` files: 19 member / public, 45 admin. Before this branch every page showed `Kudos` (the
root layout's plain `title`), except `/q/[token]`, which showed `Recognize someone` (no prefix).
There's no `not-found.tsx`, `error.tsx` or `global-error.tsx`: Next's built-in ones are used.
"Planned" is the page's part of the tab (admin pages get `Admin · ` in front, see Decisions).

### Member and public
| Route | Current | Planned | Kind |
| --- | --- | --- | --- |
| `/` | Kudos | (none: `Kudos`) | home |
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
| `/admin` | Kudos | Analytics | |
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
