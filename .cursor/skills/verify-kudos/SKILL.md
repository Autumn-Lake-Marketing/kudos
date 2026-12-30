---
name: verify-kudos
description: How to prove a Kudos change works before anyone looks at it - start the throwaway local test database, seed and reset it, run the unit tests and the Playwright browser tests (give kudos, redeem, admin overview, approve / mark redeemed, sign-in, owners, scheduled Coach announcements and holiday sets, every page a regular staff member visits, the Rewards home and its filters, blocked gift cards, approver emails, price checks) and the screenshot comparisons, decide owners (the admin_allowlist table, fail closed) and open access, run the personal-email check, sign in with test auth and click through like a user, read a failure and its trace, and update screenshot baselines on purpose. Use before saying a Kudos change is done, when CI's `e2e` job fails, or when Avi reports a bug (it becomes a test).
---

# Verify Kudos

Avi wants functional bugs caught by automated tests before he sees anything; his own review is for
design and feel. So every PR proves itself in CI with two jobs, `checks` and `e2e`, and a change is
done only when both are green on the PR's head commit (see "Required checks" below).

**Heavy runs belong in CI, not on the shared 16 GB box.** The local Supabase needs Docker and about
2 GB; if the machine you're on has no Docker (or is shared), push and let CI's `e2e` job run it,
then read its report (below). Lint, typecheck, `npm test` and the build are fine locally.

## What each check proves

| Check | Command | Catches |
| --- | --- | --- |
| Unit and database tests | `npm test` (Vitest; PGlite runs the real migrations in memory) | pure rules (points math, recap, parsing, RLS, SQL functions), the test-mode gate (`test/test-auth`) |
| Multi-connection Postgres | `KUDOS_TEST_DATABASE_URL=… npm test` (CI: `postgres:16`) | locks and races in the points functions (`test/db-pg`) |
| Built app | `npm run build && npm run test:built` | real 404s with one tab title; a signed-out visit goes to Sign in with Slack |
| `e2e/specs/give-kudos.spec.ts` | `npm run e2e` | a signed Slack form submit not saving or showing a kudos; points moved twice or not at all; the giver's "left to give" not counting it; a resent form (same view id) making a second kudos; the channel card not posted; an unsigned request accepted |
| `e2e/specs/slack-command.spec.ts` | | plain `/kudos` showing giving controls to someone who can't give points, or no hub to someone who can; a hub button that answers nothing or the wrong thing; an older manifest's `/kudos-balance`, `/kudos-prizes` or `/kudos-help` no longer answered |
| `e2e/specs/redeem.spec.ts` | | balance or stock not moving (or moving twice); the request missing from My redemptions; a double click, the same checkout form sent again (twice at once), or two tabs of one teammate making more than one request; two teammates both getting the last item |
| `e2e/specs/avi-feedback.spec.ts` | | member and admin click-to-display timings in the Playwright report (CI only), missing navigation feedback, late premium previews, extra gallery reads, private cover reuse and recovery after a failed signature (an admin uploads placeholder art to local Storage, a member views it, the admin removes it), mobile overflow, approval mode vs. recorded decisions, row and keyboard navigation, mobile Send the link through fake Slack, rewards manager ordering via Overview and Requests, single-order isolation, one spend, private order details and member tracking. Verify that recording an already-ordered shirt clears all tracking fields, a link-only shipment keeps amount and reference out of the member page and fake Slack, and a stale order tab still shows the first buyer’s warning. Review the member, admin and rewards manager screenshots in `test-results/avi-proof/` |
| `e2e/specs/delivery-details.spec.ts` | | a bad address accepted, or points held before the last button; typed text lost on a refusal; an edit getting past the review; Google sent more than the address (a local fake answers); the saved address changed without the tick, or shown to someone else; an older order's address not filling the form. Pictures in `test-results/order-proof/` |
| `e2e/specs/order-tracking.spec.ts` | | two people claiming one gift; a purchase without a claim, or points spent twice; the price warning a cent off; a second DM for a stage, or a failed one that can't be sent again; anything private on the public status page or in a DM; an old, expired or made-up link telling more than the 404; a direct gift touching the wrong saved address; Amazon looked at by the daily check; the three approval modes; members, visitors and rewards managers reaching what they shouldn't. Pictures in `test-results/order-proof/` |
| `test/db-pg/order-tracking.test.ts` | with `KUDOS_TEST_DATABASE_URL` | the same races on real connections: claims, purchases, releases, declines, address changes, first saved addresses, DMs |
| `e2e/specs/admin-overview.spec.ts` | | an overview count that doesn't match the seeded requests, or doesn't move after Approve; a rewards manager seeing admin-only queues or reaching other admin pages; a member reaching admin |
| `e2e/specs/admin-redemptions.spec.ts` | | Approve / Mark redeemed not changing the status; points spent twice (a resent "Mark redeemed"); a rewards manager losing what the request pages allow |
| `e2e/specs/sign-in.spec.ts` | | a page opening signed out; a forged session cookie getting in; test sign-in working without its secret or for someone who isn't a seeded test teammate |
| `e2e/specs/owners.spec.ts` | | a fresh database seeding anything but the three `owner-…@example.com` placeholders; an email in `admin_allowlist` not getting owner access (super admin controls), or keeping it once taken out; an empty table letting a member in or taking access from a role |
| `e2e/specs/coach-scheduled.spec.ts` | | Coach drafts: Post now not posting once; Schedule for later posting anything, losing its time or showing it in the wrong zone; a scheduled draft missing from the Scheduled section; Reschedule / Post now / Cancel schedule not doing what they say; `/api/cron/coach-scheduled` posting a due draft twice or answering without `CRON_SECRET`; a proposal offering a schedule; holiday set toggles not saving, not persisting or not changing Special dates; a member or rewards manager reaching them. Saves its pictures to `test-results/coach-proof/` |
| `e2e/specs/staff.spec.ts` | | as a **regular member** on a staging-size catalogue (about 200 rewards): any member page answering an error, missing its heading, throwing or logging a console error; a store read over a second or refused; Panera Bread (or any food and drink card) in the shop, by link or in Slack; a gift card or premium gift request lost or doubled; an admin page or download open to a member; link prefetches coming back; the crash page instead of **Try again**. Saves its pictures to `test-results/launch-proof/` |
| `e2e/specs/launch-admin.spec.ts` | | blocked gift card groups not showing, saving or taking cards out; a rewards manager unable to set the weekly digest; `/api/cron/requests-digest` or `/api/cron/price-check` answering without `CRON_SECRET` or failing with email off or a store that can't be read; the Gift shelf not showing manual checks, price reviews or shipping changes; points moving without **Accept** |
| `e2e/specs/store-landing.spec.ts` | | the Rewards home: a reward missing from the one grid, or a card of another size; a sort pill not reordering; a brand from its tile, pill or More brands showing the wrong rewards or not coming off with a second tap; a choice lost on a reload, by Back or by another choice, or leaving `/rewards`; old links, category pages, an item with a bundled photo or its checkout broken; a phone (390 and 360 px) scrolling sideways or the chosen brand out of sight; a gift hidden for stock not coming back with a price check. Pictures in `test-results/store-finish-proof/` |
| `e2e/specs/store-filters.spec.ts` | | the category pages: a brand or product type showing the wrong rewards or count, or lost on a reload, by Apply or by another filter; a pill taking off more than itself; Clear all leaving something on; a made-up brand breaking the page; one of the 64 gifts the migrations publish missing or without its photo; a gift hidden for stock showing; buying details in a member's page; an admin's product type not saving or not reaching the store. `publishStarterShelf()` publishes the first 30 too, as on staging. Pictures in `test-results/store-proof/` |
| `test/db/catalog-data.test.ts`, `test/db/premium-shelf-seed.test.ts` | `npm test` | a published gift without a real photo, a product type or points by the rule; a bundled photo missing, over 2 MB or not an image; a catalog migration changing an applied file, adding a gift twice, or undoing an admin's edit on a second run |
| `test/db/launch-hardening.test.ts` | `npm test` | a role check written bare in a read policy (runs once per row: the shop's timeout), or a policy that shows anyone more or less than before |
| `e2e/specs/screenshots.spec.ts` | | layout or style changes nobody meant on the rewards store (member) and the admin overview (admin, rewards manager) |
| `e2e/specs/design-system.spec.ts` | | Figtree missing or asked from Google; the accent or canvas not applied in light or dark; points and counts not rolling in, moving the page, or rolling with reduced motion; a hydration warning; NumberFlow's code on a page that doesn't use it; a page scrolling sideways on a phone; a focus ring gone |
| Personal-email check | `npm run check:personal-emails` (CI `checks`, before the tests) | the owner's personal addresses or the blocked domains back in any tracked file, text or binary (PNG text chunks, PDF streams, raw bytes); prints file and line only |

## Owners, admins and open access

- **Owners** (super admin permissions, whatever their own role) are the emails in the database
  table `public.admin_allowlist`, and nowhere else: never in the code, docs, tests or screenshots
  (the repo may be public). The app reads the table on the server with the service role, once per
  request (`getOwnerEmails()` in `src/lib/auth/owners.ts`; rules in `src/lib/auth/allowlist.ts`).
  **Fail closed:** if the table can't be read (or is empty), nobody is an owner, the server logs one
  line without any email, and only roles (Admin → People) give admin access. The last super admin
  can't be demoted while there are no owners (an unreadable table counts as none).
- **Adding or removing an owner** is Avi's call and a change by hand in the database, never
  something the app or the repo does: Supabase's SQL editor on the right project
  (`insert into public.admin_allowlist (email) values ('…');` /
  `delete from public.admin_allowlist where email = '…';`, lowercase, no spaces). Check with
  `select count(*) from public.admin_allowlist;`. Not a migration: that would put the address in the
  repo (and `test/db/allowlist.test.ts` allows only the init migration's placeholders). Never put a
  real address in a migration, test or doc here.
- **Fresh databases** (this local stack, CI, the unit tests' PGlite, `MemoryStore`, demo mode) have
  three placeholders: `owner-1@example.com`, `owner-2@example.com`, `owner-3@example.com`. No test
  teammate is an owner and test sign-in can't make one; `e2e/specs/owners.spec.ts` adds a test
  teammate's email to the throwaway table inside a test (the reset takes it out). Demo mode: sign in
  as the demo owner with `KUDOS_DEMO_USER_EMAIL=owner-1@example.com`.
- **Staging open access** (`KUDOS_OPEN_ACCESS=1`, `KUDOS_ENVIRONMENT=staging`) needs
  `KUDOS_OPEN_ACCESS_EMAIL` now: there's no default. Unset or blank, open access is refused
  (everyone signs in with Slack) and the log says why once.
- **The personal-email check:** `npm run check:personal-emails` scans every tracked file
  (`git ls-files`; commit new files first) for the owner's personal addresses (known only by their
  SHA-256 in `scripts/personal-emails.ts`, also inside longer lookalikes and with an encoded `@`)
  and two blocked domains (built from parts there), in text and in binary files' bytes and
  compressed text. It prints `file:line` (or `file (binary)`) only. `-- --ref <commit>` checks an
  older commit's files. Pixels and video frames can't be read: look at every screenshot or video you
  add, and take them as a test teammate (`e2e-…@example.com`), never in demo mode as a real person.

## Start the local test database

Needs Docker and Node 24. From the repo root:

```bash
npx supabase start -x realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
# Applies every migration in supabase/migrations in order, then supabase/seed.sql (the fake seed).
# Point the app and the tests at it (local, throwaway values; never the shared project):
eval "$(npx supabase status -o env \
  --override-name api.url=NEXT_PUBLIC_SUPABASE_URL \
  --override-name auth.anon_key=NEXT_PUBLIC_SUPABASE_ANON_KEY \
  --override-name auth.service_role_key=SUPABASE_SERVICE_ROLE_KEY \
  --override-name db.url=E2E_DATABASE_URL | grep -E '^(NEXT_PUBLIC_SUPABASE_URL|NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY|E2E_DATABASE_URL)=' | sed 's/^/export /')"
export NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

If `supabase start` complains about the Slack (OIDC) provider, export placeholder values first:
`SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_CLIENT_ID=e2e-not-a-real-client` and
`SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_SECRET=e2e-not-a-real-secret`. Stop it with `npx supabase stop`
(`--no-backup` to throw the data away).

Every e2e helper refuses a database or Supabase URL that isn't `localhost` / `127.0.0.1`
(`e2e/db.ts`), so a test can't touch the shared Supabase project or any live database.

## Seed and reset

- `npm run e2e:seed`: on a database an earlier run used, its snapshot is put back first (so last
  run's leftovers don't become the new start); then the fake seed again (harmless: every insert is "on conflict do nothing") plus
  the e2e data (`e2e/seed.ts`): the test teammates (below), their starting points (member 1,000,
  receiver 400, admin 200), two prizes with known stock (**E2E Desk plant**, 120 points, 5 left;
  **E2E Concert tickets**, 200 points, 1 left) and four requests on fixed dates (two waiting, an
  approved donation, an approved T-shirt). Then it saves a snapshot of every `public` table in the
  `e2e_snapshot` schema.
- `npm run e2e:reset`: every `public` table back to that snapshot (one transaction).
- After **any** new migration, start from a clean local database: `npx supabase db reset` (migrations +
  fake seed), then `npm run e2e:seed` (or just `npm run e2e`). The seed and the reset stop and say so
  when the snapshot is missing a table or column, but a migration that only adds rows or changes a
  type would otherwise be undone by restoring the old snapshot.
- `npm run e2e` does both on its own: the seed once per run (global setup), the reset before
  **every** test, so no test depends on another's leftovers or order.
- Test data is marked: emails `e2e-…@example.com`, names "E2E …", directory ids starting `e2e0`.
  It exists only in the throwaway database (never a migration). To find it:
  `select * from public.people where email like 'e2e-%@example.com';`

## Run the tests

```bash
npm run lint && npm run typecheck && npm test        # unit and database tests
npm run build && npm run test:built                   # the built app's 404s and sign-in redirect
npm run build                                         # with the env above: NEXT_PUBLIC_ values are baked in
npx playwright install chromium                       # once
npm run e2e                                           # every spec, screenshots included
npx playwright test e2e/specs/redeem.spec.ts          # one spec
npx playwright test -g "two tabs" --headed            # one test, watching the browser
npx playwright test --ui                              # step through with the time-travel UI
```

`playwright.config.ts` starts the fake Slack API (`e2e/fake-slack.ts`, 127.0.0.1:4010) and
`next start` on port 3000 in test mode, with every outside service off (Tremendous, email, GIF
services) and a fresh random `KUDOS_TEST_AUTH_SECRET` and Slack signing secret per run. Chromium
only, 1440×900, `Asia/Hebron`, `en-US`, one worker (one shared database), retries 1 in CI. The app
also gets a per-run `CRON_SECRET` (`E2E_CRON_SECRET`), so a spec can call a cron route the way
Vercel does (`Authorization: Bearer $E2E_CRON_SECRET`).

## Test sign-in (test mode)

`POST /api/test-auth/sign-in` with header `x-kudos-test-secret: <KUDOS_TEST_AUTH_SECRET>` and body
`{"user": "member" | "receiver" | "rewards_manager" | "admin" | "super_admin"}` signs that seeded
teammate in with a **real Supabase session** on the local Supabase. Nothing else is bypassed: the
Kudos gate (Slack identity, workspace, directory), row level security and the role guards decide
everything after it, exactly as for Sign in with Slack, because the test people are seeded like
real teammates (a `slack_oidc` identity in workspace `TE2E00000`, a directory row, a role).

It's off (the route is a 404, everyone signs in with Slack) unless **all** of these hold
(`src/lib/test-mode.ts`, tested in `test/test-auth`):

1. `KUDOS_TEST_AUTH=1`
2. `KUDOS_TEST_AUTH_SECRET` is set and at least 32 characters, and the request carries it
   (compared in constant time)
3. `KUDOS_ENVIRONMENT=test` (`staging` and `production` never turn it on)
4. **not on Vercel at all**: `VERCEL` is set on every Vercel build and function. Our staging is a
   *production* deploy on its own Vercel project, so `VERCEL_ENV` can't tell staging from production,
   and CI runs `next start` (where `NODE_ENV=production` is normal), so `NODE_ENV` can't either.
   Refusing all of Vercel is the only rule that can't be fooled by a mislabelled deploy.
5. the site (`NEXT_PUBLIC_SITE_URL`) and the request's host are `localhost` / `127.0.0.1` (or a host in
   `KUDOS_TEST_AUTH_HOSTS`, private network names only), never a `KUDOS_PRODUCTION_HOSTS` host, the staging
   site or any other public address
6. `NEXT_PUBLIC_SUPABASE_URL` is a local Supabase (so it can never sign anyone in to the shared project)

When `KUDOS_TEST_AUTH=1` is set but refused, the server logs one warning (never the secret).
Test mode also sends the app's Slack calls (and `response_url` replies) to the local fake Slack API
(`KUDOS_TEST_SLACK_API_URL`) instead of Slack, and refuses every Slack call when that isn't a local URL
(never a fallback to slack.com); a test can read what "was posted" from `GET http://127.0.0.1:4010/__calls`.

## Click through like a user

With the database up and the env above:

```bash
npm run build
export KUDOS_TEST_AUTH=1 KUDOS_ENVIRONMENT=test KUDOS_TEST_AUTH_SECRET="$(openssl rand -hex 32)" \
  KUDOS_SLACK_TEAM_ID=TE2E00000 SLACK_BOT_TOKEN=xoxb-e2e-not-a-real-token \
  KUDOS_TEST_SLACK_API_URL=http://127.0.0.1:4010/api SLACK_SIGNING_SECRET="$(openssl rand -hex 32)"
npx tsx e2e/fake-slack.ts &            # the fake Slack API
npx next start -p 3000 &               # the app, in test mode
npm run e2e:seed
npm run e2e:sign-in -- admin           # saves test-results/.auth/admin.json
npx playwright open --load-storage=test-results/.auth/admin.json http://localhost:3000/admin/overview
```

The key flows, by hand: as **member**, Rewards → E2E Desk plant → Redeem → "Request it for 120
points" → you land on the request, it's in My redemptions and the balance dropped by 120. As
**admin**, Overview shows 7 requests needing action, 4 waiting for approval, 1 in the Order queue;
open a waiting request → Approve; open the approved donation → Mark redeemed → "Redeemed". As
**rewards_manager**, only Requests and the Order queue. Giving kudos happens in Slack: send the
signed form submit the way `e2e/slack.ts` does (or run `give-kudos.spec.ts`). `npm run e2e:reset`
puts everything back.

**Scheduled Coach announcements** (as **admin**). The seed has no Coach drafts; add a bot token and
a draft on the local database (the reset takes them out), the way `coach-scheduled.spec.ts` does:

```sql
insert into public.kudos_bot_tokens (id, name, token_prefix, token_hash, scopes, created_by)
  values ('e2e0e000-0000-4000-8000-000000000001', 'Kudos Coach', 'kudos_coach_E2eCch', repeat('c', 64), '{read,draft}', 'e2e-super-admin@example.com');
insert into public.kudos_coach_drafts (token_id, kind, title, body, proposed_date)
  values ('e2e0e000-0000-4000-8000-000000000001', 'announcement', 'E2E note', 'Thanks, everyone.', current_date + 3);
```

Then Admin → Recognition → **Coach drafts** → Review: the draft offers **Post now** and **Schedule
for later** (prefilled with the proposed day at 09:00, "Time in Asia/Hebron"). Schedule it: the page
says **Scheduled for <date, time> (Asia/Hebron)** with Reschedule / Post now / Cancel schedule, and
the list shows it under **Scheduled**. A past date is refused ("That time has already passed…").
To see the cron post it, make it due and call the route with the run's secret:
`update public.kudos_coach_drafts set scheduled_for = now() - interval '1 minute' where scheduled_for is not null;`
then `curl -H "Authorization: Bearer $E2E_CRON_SECRET" localhost:3000/api/cron/coach-scheduled`
(the answer lists the posted ids; `GET 127.0.0.1:4010/__calls` shows one `chat.postMessage` to
`CE2EKUDOS`; a second call posts nothing; no header = 401).

**Holiday sets** (as **admin**): Admin → Recognition → **Special dates** says "On: Secular / US
holidays and Jewish holidays. Off: Christian / other religious holidays."; Christmas Day shows **Off
(set turned off)**. Tick **Christian / other religious holidays**, untick **Jewish holidays**, **Save
holiday sets**, reload: the boxes stay, Christmas Day loses the pill and Hanukkah gets it
(`select holiday_sets from public.settings;`). As **member** or **rewards_manager** the page sends
you to Admins only.

**As a regular staff member** (as **member**, the pass to do before any demo): Home, Rewards and each
category (Gift cards, Premium gifts, Apparel, Experiences, Give back), All rewards, Featured, a reward,
its checkout, My redemptions and a request, Leaderboard, Challenges, Feedback, Give an award
(`/awards/give`), Celebrations. Each opens at once, with no admin links in the menu; `/admin` says
**Admins only**. `e2e/launch-data.ts` (`seedStagingSize()`) adds a catalogue the size of staging's,
because an almost empty shop hides slow queries. If a store read fails, the page says **We couldn't
load rewards** with **Try again**: to see it, `revoke select on table public.prizes from
authenticated;` on the local database, open Rewards, then `grant select on table public.prizes to
authenticated;` and press the button.

**Blocked gift cards** (as **admin**): Admin → Rewards → Overview → **Blocked gift card groups** lists
Food and drink with how many cards it keeps out; those cards are in **Archived**, and **Restore** on
one answers "Food and drink gift cards are blocked…". Block another group: its cards leave the shop;
Unblock it: they stay archived until restored. As **member**, `/rewards/all?q=panera` finds nothing.

**Approver emails** (as **rewards_manager**): Admin → Overview → **Request notifications** has Slack DM,
Email and **Weekly email digest**, and says email isn't turned on. Untick the digest, Save, reload: it
stays off (`select * from public.kudos_notification_prefs;`). The digest's cron with email off:
`curl -H "Authorization: Bearer $E2E_CRON_SECRET" localhost:3000/api/cron/requests-digest` answers
`"status":"off"`; no header = 401. Never set a real `RESEND_API_KEY` in a test run.

**Price reviews** (as **admin**): Admin → Rewards → **Gift shelf**. The daily check's route is
`/api/cron/price-check` (same header); it visits the buy links of published gifts, so locally give a
gift a link that can't answer (`https://store.invalid/x`): it then says **Needs a manual check** with
the reason on the gift's page. To see a price change and a shipping change without a store, on the
local database (as the service role; the second call is the change):

```sql
set role service_role;
select public.kudos_record_bot_check('<gift id>', 'ok', 4200, null, 'in_stock', false, 0, 'https://store.invalid/x', null);
select public.kudos_record_bot_check('<gift id>', 'ok', 6000, null, 'in_stock', false, 799, 'https://store.invalid/x', null);
```

The shelf shows **Price reviews waiting** (the points are still the old ones until **Accept new
points**) and **Shipping changed** (**Got it** clears it). Record a price on a gift that needs a
manual check: the mark goes for 7 days.

**The Rewards home** (as **member**; `publishStarterShelf()` in `e2e/launch-data.ts` publishes the first 30
gifts too, the migrations do the other 64). Rewards opens with eight brands, one pill bar and every reward
below. Tap **Apple**: only Apple, the tile and the pill are on, the address is `/rewards?brand=Apple`; tap it
again: everything is back. **Points: low to high** reorders the whole grid. **More brands** → type "yet" →
**YETI**. Pick **Gift cards** under Type, **Points range**, **In stock**; each has a pill to take it off, and
**Clear all**. Reload and Back keep the choices. At 390 px nothing scrolls sideways. In demo mode the first 30
show a placeholder picture (their photos are uploaded ones, never in the repo). The e2e seed takes the
catalog's buy links off, so the daily price check never reaches a real store from a test.

**An order from checkout to delivery.** As **member**, add a premium gift (`seedStagingSize()`), Redeem it
and fill in the details with a 555-01xx phone. The fake Google (`npx tsx e2e/fake-google.ts`, port 4011;
run the app with `KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY=e2e-not-a-real-key` and
`KUDOS_TEST_GOOGLE_ADDRESS_URL=http://127.0.0.1:4011/validate`) confirms any street, except ones with
*Mispelled* (a suggestion), *Unknown* (not confirmed), *Quota* or *Slow* (format checked only). Approve it as
**admin**; in the **Order queue** claim it, record the purchase, ship it with UPS and a number. Open the
status link from `GET 127.0.0.1:4010/__calls` in a private window. `POST 127.0.0.1:4010/__fail`
`{"channel":"UE2EMEMBER"}` makes the member's next DM fail, to see **Send the DM again**. Without Docker, demo
mode shows the pages (not RLS or races): `KUDOS_DEMO_MODE=1 npm run dev`.

## Read a failure

- In the PR: the `e2e` job's annotations name the failing test and line.
- Download the **playwright-report** artifact from the run (Actions → the run → Artifacts), unzip,
  then `npx playwright show-report playwright-report`: each failure has the error, the screenshot at
  the failure, a video of the whole test, and the trace.
- `npx playwright show-trace test-results/<test folder>/trace.zip`: every action with the page
  before and after it, the network (each request and answer), and the console.
- A screenshot mismatch shows expected / actual / diff side by side in the report; the files are
  `test-results/<test folder>/*-actual.png` and `*-diff.png`.
- The app's own server log is in the job's "Browser tests" step output.

## Screenshots

Baselines live in `e2e/__screenshots__/screenshots.spec.ts/`. They're made on Linux
(`ubuntu-24.04`, Chromium from `@playwright/test` 1.65.2): screenshots from macOS or another
Playwright version differ in font rendering, so never commit baselines made elsewhere. Up to 0.2% of
the pixels may differ (`maxDiffPixelRatio: 0.002`, per-pixel `threshold: 0.2`), for anti-aliasing;
anything a person would notice is far more. Animations are off, the caret hidden, pictures waited
for, and every date these pages show is fixed by the e2e seed (the fake seed's requests are dated
relative to today, so `e2e/seed.ts` pins the one that shows on the overview). If a new screenshot
shows something that moves with the clock, pin it in the seed (or `mask` it) rather than loosening
the tolerance. In CI a missing baseline fails (`updateSnapshots: "none"`).

Changing a page on purpose:

1. Push the change. The `e2e` job fails on the screenshot, with the new picture in the
   **playwright-report** artifact (`test-results/…/*-actual.png`) and the diff next to it.
2. Look at the diff. Only what you meant to change may differ.
3. Make the new baselines on the same Linux: Actions → CI → Run workflow on your branch with
   **update_screenshots** checked, then download the **e2e-screenshots** artifact (or copy the
   reviewed `*-actual.png` over the baseline with the baseline's name). Locally only through the
   official image: `docker run --rm --network host -v "$PWD":/work -w /work
   mcr.microsoft.com/playwright:v1.65.2-noble npm run e2e:update` (with the env above).
4. Commit the PNGs with a line in the PR saying what changed and why, and put the new pictures in
   the PR so the reviewer sees them.

The design system's before / after pictures (`docs/screenshots/design-system`) come from the same run
(`e2e/specs/design-shots.spec.ts`), in `test-results/design-shots/`.

The admin pictures in `docs/screenshots` are taken the same way, as the seeded super admin, never as
a real person: Actions → CI → Run workflow on your branch with **docs_screenshots** checked
(`e2e/specs/docs-screenshots.spec.ts`, skipped otherwise), then take them from the
**playwright-report** artifact's `test-results/docs-screenshots/`, look at each, and copy it over the
doc's picture.

## Every bug Avi reports becomes a test

Reproduce it as a failing test first (a Vitest test for a rule, a spec in `e2e/specs` for a flow,
seeding what it needs in `e2e/seed.ts`), see it fail, fix it, see it pass, and say in the PR which
test covers it.

## Required checks

Require `checks` and `e2e` on `feat/kudos-phase1` and `main`. GitHub can't enforce that yet (Free
plan, private repo: the branch protection and rulesets APIs answer 403), so the rule is procedural:
nobody merges a PR whose checks aren't both green on its head commit. How to turn the real
requirement on later: `docs/ci-required-checks.md`.
