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
- [x] 1. Read the files in the brief; this file (plan, nav before / after, decisions) (`09de95b`)
- [x] 2. Sidebar memory: stable group ids (`ADMIN_GROUP_IDS`), the `kudos_sidebar` cookie
  (`<sidebarUserKey()>:<id>,<id>`, `src/lib/nav/sidebar-memory.ts`), read by the async `Header` on the
  server (`savedCollapsedGroups()`), so each `<details>` renders open / closed in the first HTML; the
  current page's group shown open without saving it (`groupIsOpen()`); toggles write the cookie
  (`afterToggle()`, `sidebarCookieString()`); the phone drawer is the same element. Page tests render
  through `test/render.ts` (React's async renderer; output identical) (`8534e98`)
- [x] 3. Requests in the main sidebar (admins; rewards managers in step 8) with the needs-action badge
  (`requestsBadge()`: hidden at 0, "99+", "3 requests need action"); the count server-side in Header
  (`requestsNeedingActionCount()`, `needsAction()`), no badge on a failed read (`8534e98`)
- [x] 4. Admin Overview `/admin/overview` ("Overview"): Requests inbox (count, 5 oldest, See all, N
  waiting for approval), queue cards (Order queue, Challenge claims, QR inbox; "All caught up"),
  quick links; `loadOverview()` reads each count on its own (a failure = 0). Tests:
  `test/admin-layout/overview.test.ts` (`8a5786e`)
- [x] 5. Admin sidebar under 5 headings; folded pages reachable (Approvals on the Requests toolbar
  and Overview; Challenge claims and QR inbox were already linked from their parents; Settings →
  More settings: Branding, Test mode, Point giving for super admins) and lighting their parent
  (`also`; exactly one item lit, `litHref()` with the `shortcut` rule) (`8534e98`)
- [x] 6. README "### Admin sidebar", CLAUDE.md navigation (`142a3e3`)
- [x] 7. Tests (`test/active-nav.test.ts` rewritten for the new layout, `test/admin-layout/sidebar-memory.test.ts`,
  `overview.test.ts`; nav expectations in `roles-ui`, `round1/sidebar-pages`, `awards/admin-awards`,
  `surveys/admin-surveys` updated to the new grouping); lint, typecheck, test, build, test:built (`142a3e3`)
- [x] 8. Rewards manager role: migration `20261217000100_kudos_rewards_manager.sql`; `KudosRole`,
  People picker / labels / help / confirms; `authorizeFulfilment()`, `fulfilmentAccess()`,
  `requireFulfilmentPage()`, `assertFulfilment()` on the fulfilment pages, actions and the requests
  CSV only; the admin layout lets a rewards manager through only on `isFulfilmentPath()` (the path from
  `src/proxy.ts`); Slack buttons through `requestHandlerBySlackId()` (`544a2ae`)
- [x] 9. Notifications: `notifyRequestHandlers()` (handlers minus the requester minus opted-out;
  Slack DM with an "Open the request" link button; email through Resend, `src/lib/email`, off by
  default), hourly reminders (`/api/cron/request-reminders`, `kudos_request_reminders`, Fri / Sat
  skipped), the "Request notifications" card on Overview (`saveRequestNotificationsAction`) (`544a2ae`)
- [x] 10. Tests for steps 8–9: `test/db/rewards-manager.test.ts` (static + PGlite: runs twice, the
  check, the functions, RLS for manager / member / admin / anon, prefs and reminder tables),
  `test/admin-layout/rewards-manager-access.test.ts` (every other admin page, action and download
  refused; the fulfilment ones allowed; only super admins assign; sidebar; prefs only the caller's),
  `request-notifications.test.ts` (recipients, emails, Resend request shape, reminders once, Fri / Sat,
  give-back, limit, Slack buttons), `proxy-and-cron.test.ts`, `supabase-store.test.ts` (+2); the
  store balance is points only (`rewards-store.test.ts`); migration-order suites shifted by one
- [x] 11. Review stack (council, up to 5 rounds: roles and security; Gemini Neon skipped by the picker): **passed in round 4**
  - Round 1: Opus 8.5 (approve), Codex 8, Grok failed ("Connection stalled repeatedly"). Fixed: a
    current group closed on its page no longer stays closed after navigating away and back (the
    override is cleared on every navigation; Codex F1; new jsdom test `sidebar-toggle.test.ts`, which
    also checks hydration matches the server HTML and the cookie writes); log-mode email logs ids
    only, never the subject (it names the requester and the reward; Codex F2); a request's page
    shows a rewards manager no link to the prize editor and no "use a points adjustment" advice
    (Opus F1); a rewards manager's sidebar has the Order queue (Opus F2; lit on that page); own
    finding: a reminder DM carries only "Open the request" (it isn't remembered or redrawn, so
    Approve / Decline there could go stale). Declined: the Tremendous balance line in DMs to
    rewards managers (Opus F3: they already see costs and buy links in the Order queue; Avi can say
    otherwise); removing the `notifyAdminsOfRequest()` wrapper (Opus F4: keeps the older name and
    its tests, no behaviour); a count-only query for the badge (Opus F5: open requests are few;
    later); a rewards manager approving their own request (Opus F6: admins already can, the brief
    doesn't forbid it; listed for Avi under Decisions 17)
  - Round 2: Opus 9 (approve), Grok 9 (approve), Codex 8.5. Fixed: a reminder run can't be cut off
    by the platform with a reminder claimed but never tried (Codex F3): no new reminder starts after
    30 s (`RUN_BUDGET_MS`; the rest stay unclaimed for the next run), one reminder is given up on
    after 20 s and its claim given back (`REMINDER_TIMEOUT_MS`; a late Slack DM then means at worst a
    second reminder, never none), emails go out together (one wait, not one per person) and wait
    8 s at most. Tests: `request-notifications.test.ts` (+3)
  - Round 3: Grok 9 (approve), Opus 8.5, Codex 8.5. Fixed: emails sent together are spaced to
    Resend's rate limit (2 a second by default, `RESEND_PER_SECOND`) and a 429 is tried once more
    after its Retry-After with the same idempotency key (Opus F4); the reminder log is a lease like
    the weekly reminder's DMs: `kudos_claim_request_reminder()` (service role, 10 minutes), then
    `sent_at`, so a run the platform cuts off right after its claim (even a claim whose response
    never came back) leaves a lease that runs out and a later run sends it (Codex F3); a comment
    (Opus F5). Declined: sending the Slack DMs together too (Grok F6: a handful of handlers is a few
    seconds, inside the 20 s budget, and one at a time stays clear of Slack's rate limits; the worst
    case is a second reminder, never none). Tests: `request-notifications.test.ts` (+2),
    `db/rewards-manager.test.ts` (the lease), `supabase-store.test.ts`
  - Round 4: Opus 9, Codex 9, Grok 9 (all approve). **Passed.** Opus F7 (nit): the pacing test runs
    on a fake clock (exact 50 ms steps), so a slow CI machine can't make it flaky (test only)
- [ ] 12. `vercel.json` (done in step 9); push; ONE PR into `feat/kudos-phase1`; CI green; screenshots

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

1. **The spec file isn't in the worktree**; the brief is the spec.
2. **Templates**: `/admin/templates` is a redirect on the base (the kudos types build), so there's no
   Templates item; the redirect stays.
3. **The cookie's user key** is the first 12 hex characters of a SHA-256 of
   `kudos-sidebar:<lower-case email>` (not an HMAC): it only keeps one person's collapsed groups off
   someone else's sidebar on a shared browser; nothing is authorized by it. The value is URI-encoded
   when written (a comma isn't cookie-safe); Next's cookie reader decodes it.
4. **Header is async** (it reads the cookie, the Requests count and, on member pages, whether they're
   a rewards manager), as the brief asked, so no page has to pass anything. `renderToStaticMarkup()`
   can't render async components, so page tests render through `test/render.ts` (`prerenderToNodeStream`
   with React's text-separator comments removed: the same HTML).
5. **One lit item**: the main list's Requests is a `shortcut`. An admin on a request page sees
   Admin → Rewards & points → Requests lit (its group opens); a rewards manager (no Admin section)
   sees the shortcut lit.
6. **Point giving** leaves the sidebar for Settings → More settings, still owners and super admins
   only (`superOnly`, `moreSettings()`); `/admin/settings/giving` lights Settings.
7. **Rewards managers can't cancel a direct gift** waiting for an address (the Order queue hides the
   button; `cancelDirectGiftAction` stays `assertAdmin()`), nor see the direct gifts list: the brief
   lists only the order / ship / deliver steps, and "Direct gifts can't be sent by a manager".
8. **Who handles requests is a new rule** (`isRequestHandler()`, `listRequestHandlers()`,
   `requestHandlerBySlackId()`); `isRedemptionAdmin()` / `listRedemptionAdmins()` stay admins only
   because challenge claim reviews, QR moderation and the low balance alert also use them.
9. **Settings and the ledger on the fulfilment pages** are read with the service role after the
   check (settings RLS stays admins only, as the brief says); a rewards manager's request page reads
   only that request's points entries. "Edit the prize" is hidden for them.
10. **Emails mirror the Slack notice**: also for auto-approved requests' info notice (as Slack), one
    recipient per email, Resend's `Idempotency-Key` per request / kind / person. Log mode logs the
    request and person ids only (never addresses, subjects or bodies: they carry names); errors carry person ids and statuses only. A failed
    settings read means everyone on (a notice too many beats none).
11. **Reminder stage** = the status the request waits in (`requested`, `approved`, `ordered`,
    `shipped`), measured from when it got there; only while it needs action (`queueStage()`), so a
    vendor order being placed gets none. A claim is a 10-minute lease, then marked sent; it's given
    back at once only when the reminder reached nobody and something failed; with everyone opted
    out it's marked sent. At most 25 a run. The
    reminder isn't sent to the fulfillment channel (DMs and emails only).
12. **The reminders cron is hourly** (`0 * * * *`) as the brief says; Vercel's Hobby plan allows
    only daily crons, so staging needs a plan that allows it (noted in the README).
13. **Layout path**: `src/proxy.ts` always overwrites `x-kudos-path` with the request's own path; no
    header (outside the proxy) = only admins are let through the layout. Each page's guard stays the
    real check.
14. **Role check widening** drops and re-adds `people_giving_settings_role_check` with the same name
    (no rows change); re-running the older roles migration afterwards never narrows it again (its
    `if not exists` guard).
15. **New policies beside the old** (`*_select_fulfilment`, `using (can_fulfil_rewards())`) rather
    than replacing `is_admin()` policies, so nothing an admin or member sees changes. The prize
    photos bucket (`storage.objects`) isn't widened: the fulfilment pages don't show photos.
16. **The store balance** (`StoreBalance`) shows points only; `balanceParts()` / `balanceText()`
    keep their dollar part for anything else that might use them (nothing in the UI now).
17. **For Avi:** a rewards manager (like an admin today) can approve or mark redeemed their own
    request. The brief doesn't forbid it; refusing it would be a one-line check in
    `transitionRedemptionAction` / `decideRedemption()` if wanted. Rewards managers also see the
    Tremendous balance line in the request DM (they see costs and buy links in the Order queue).
18. **A rewards manager's sidebar has the Order queue** too (Home … Requests, Order queue, Overview):
    the brief lists Requests and Overview, but the Order queue is half of their job and was otherwise
    reachable only through Overview (review round 1).

