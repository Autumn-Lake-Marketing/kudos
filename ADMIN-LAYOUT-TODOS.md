# Kudos: admin layout, Rewards manager role and request notifications: progress

Branch `feat/kudos-admin-layout` off `origin/feat/kudos-phase1` @ `1d7d50f` (worktree
`/workspace/kudos-app-feat-kudos-admin-layout-wt`; the Rewards store and kudos types + GIFs builds are
already on the base). ONE PR into `feat/kudos-phase1`, never `main`. One new additive migration, a
repo file only (never applied anywhere from here); no deploys, no live database, Slack or email
sends; `vercel.json` `git.deploymentEnabled["feat/kudos-admin-layout"] = false`. The PM's
`admin-layout-spec.md` isn't in the worktree: the brief is the spec. Ticked after every step with
its commit and tests.

## Why (Avi, Dec 15)
- Collapsed sidebar sections open again on every page and reload: they must stay collapsed.
- "As an admin it was really hard to find the request page" (Requests = `/admin/redemptions`), and
  the admin sidebar has too many subsections.
- Added: a **Rewards manager** role (between Member and Admin) that handles Requests and the Order
  queue only; everyone who can act on a request is notified (Slack DM + email, reminders,
  per-person on / off).

## Steps
- [ ] 1. Read the files in the brief; this file (plan, nav before / after, decisions)
- [ ] 2. Sidebar memory: stable group ids, the `kudos_sidebar` cookie (`<userKey>:<id>,<id>`), read by
  Header on the server so each `<details>` renders open / closed, the current page's group shown
  open without saving it, toggles write the cookie
- [ ] 3. Requests in the main sidebar (admins, and rewards managers in step 8) with the needs-action
  badge (hidden at 0, "99+", "3 requests need action"); the count server-side in Header, no badge
  on a failed read
- [ ] 4. Admin Overview `/admin/overview`: Requests inbox (count, 5 oldest, See all, N waiting for
  approval), queue cards (Order queue, Challenge claims, QR inbox; "All caught up"), quick links
- [ ] 5. Regroup the Admin sidebar under 5 headings; folded pages reachable and lighting their parent
- [ ] 6. Titles and docs: README "### Admin sidebar", CLAUDE.md
- [ ] 7. Tests for steps 2–6; lint, typecheck, test, build, test:built
- [ ] 8. Rewards manager role: migration, `KudosRole`, People picker, `fulfilmentAccess()` /
  `requireFulfilmentPage()` / `assertFulfilment()` on the fulfilment pages, actions and export
  only; the admin layout lets a rewards manager through only there; Slack buttons
- [ ] 9. Notifications: recipients (handlers minus the requester minus opted-out), Slack DM with an
  "Open the request" link button, email through Resend (off by default), hourly reminders
  (`kudos_request_reminders`, Fri / Sat skipped), the per-person "Request notifications" card
- [ ] 10. Tests for steps 8–9
- [ ] 11. Review stack (council, up to 5 rounds: roles and security)
- [ ] 12. `vercel.json`; push; ONE PR into `feat/kudos-phase1`; CI green; screenshots

Extra (same PR): the store's balance line shows points only (no "$"), gift-card dollar values unchanged.

## Admin sidebar: before / after

Before (23 items): Analytics (`/admin`); **Recognition**: Kudos types, Spot awards, Challenges,
Challenge claims, QR codes, QR inbox, Celebrations; **Feedback**: Surveys; **Rewards**: Overview
(`/admin/prizes`), Gift shelf, Order queue, Direct gifts, Requests (`/admin/redemptions`), Reports;
flat: People, Approvals, Points; **Settings**: Settings, Point giving (super only), Branding, Test mode.

After (main list for admins: Home, Rewards, Feedback, Challenges, Celebrations, **Requests** [badge]):

```
Overview            /admin/overview
People              (id people)       People
Recognition         (id recognition)  Kudos types, Spot awards, Challenges, Surveys, Celebrations, QR codes
Rewards & points    (id rewards)      Requests [badge], Order queue, Rewards catalogue, Gift shelf, Direct gifts, Points
Reports             (id reports)      Analytics (/admin), Spend report (/admin/rewards/reports)
Settings            (id settings)     Settings
```

Folded pages (no page moves, every redirect kept) and what they light:

| Page | Reached from | Lights |
| --- | --- | --- |
| `/admin/approvals` | Requests page toolbar, Overview ("N waiting for approval") | Requests |
| `/admin/recognition/claims` | Challenges page ("Review claims", already there), Overview | Challenges |
| `/admin/recognition/qr-inbox` | QR codes page ("QR inbox", already there), Overview | QR codes |
| `/admin/settings/branding`, `/admin/test-mode`, `/admin/settings/giving` (super) | Settings page "More settings" | Settings |

Rewards manager: Home, Rewards, Feedback, Challenges, Celebrations, **Requests** [badge],
**Overview**; no Admin section.

## Decisions
