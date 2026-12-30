# Kudos — notes for Claude

In-house employee recognition app. Phase 1 (kudos, recap, celebrations, admin) is PR #1 on
`feat/kudos-phase1`. Phase 2 (points and prizes) is built on `feat/kudos-phase2` and merges into
`feat/kudos-phase1`, never straight into `main`. Build only what the current phase's product lock
lists, nothing from its "Out of scope".

## Stack
- Next.js (App Router) + TypeScript, deployed on Vercel (crons in `vercel.json`).
- Supabase: Postgres with Row Level Security on every table, migrations in `supabase/migrations`,
  fake seed in `supabase/seed.sql`. Sign in with Slack via Supabase Auth (Slack (OIDC), `slack_oidc`).
- Slack app via raw Events API / interactivity in Next route handlers (`src/app/api/slack/*`);
  manifest in `slack/manifest.yml`. Every Slack request is signature + timestamp verified.
- Tests: Vitest (`npm test`). Checks: `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`,
  `npm run check:personal-emails`.
  Browser tests: Playwright (`npm run e2e`; CI job `e2e` beside `checks`, both must be green) on a
  throwaway local Supabase in test mode, with screenshot baselines in `e2e/__screenshots__`. How to
  run, read and update them, and click through as a test user: `.cursor/skills/verify-kudos/SKILL.md`.

## Rules
1. Work only in your own git worktree on a feature branch. Never push to `main`. You may merge your
   own PR into `feat/kudos-phase1` once CI is green on its head commit and the review stack has
   passed. Merging `feat/kudos-phase1` into `main` and any production deploy still need Avi's OK.
   Don't touch other repos or files outside the worktree.
2. Never read or print secrets (`.env*` files other than `.env.example`, secret stores).
   Every key goes in `.env.example` as an empty placeholder.
3. No deploys, no live Supabase migrations, no Slack app creation, no posts to any real Slack
   workspace. Migrations are repo files only.
4. Don't copy Matter (matterapp.com) code, branding, copy or ritual names (including their
   Friday feedback ritual name). Use our own wording.
5. Seed and test data use fake people only (`@example.com` emails) and generic placeholder
   images (no real brand logos).
6. Points: the append-only `points_ledger` is the source of truth. Balances, allowance used and
   holds are always derived from it; never store a running balance, never update or delete
   ledger rows (fix mistakes with an `adjust` entry and a reason).
7. Money: there are no payments, payouts or card charges. Fulfillment is manual by default.
   The Tremendous gift-card adapter is real but sandbox-first: off unless
   `KUDOS_TREMENDOUS_ENABLED=1` (then no HTTP calls at all), the sandbox base URL unless
   `KUDOS_TREMENDOUS_BASE_URL` is set, and its tests mock HTTP (`test/fake-tremendous.ts`).
   Never call production Tremendous or read a real key from here. The print-on-demand
   (Printful) adapter is a stub that stays dark: behind an env flag, no HTTP calls. No vendor
   keys in the repo. Gift-card codes and reward links are never logged, exported to CSV,
   seeded or committed.

## Design system
Follow the shared Autumn Lake design system: docs/DESIGN.md (tokens, Figtree, components, tab titles "App – Page", approved UI libraries).
Use its tokens and base components; do not introduce new palettes, fonts, or UI libraries. Accent exceptions must be recorded here as approved by Avi.
Accent exception: Kudos purple #5B45C9, kept provisionally pending Avi's visual review.

- Kudos styles are plain CSS in `src/app/globals.css` (no Tailwind, no Radix): the guide's tokens are the
  two blocks at the top (light, and dark through `prefers-color-scheme`), and no rule below them has a
  colour value (`test/design-system.test.ts`, which also checks contrast in both themes). `.always-light`
  keeps a part light in dark mode (the public QR page, posters, the brand preview).
- Figtree is `src/app/fonts.ts` (`next/font`, downloaded at build, served by us; `test/next-font-stub.ts`
  stands in for it in Vitest).
- Prominent numbers (balances, allowance left, stat tiles, overview counts) use `RollingNumber`
  (`src/components/RollingNumber.tsx`, `@number-flow/react`) with the number as it should read; the real
  text stays in the page. Never in tables or lists. Page tests read it as plain text (`renderHtml()` /
  `plainNumbers()` in `test/render.ts`).

## Conventions
- Owners (the admin allowlist) live in one place: the `admin_allowlist` table, never in the code,
  docs, tests or screenshots (the repo may be public). The app reads it on the server only:
  `getOwnerEmails()` / `isOwnerEmail()` (`src/lib/auth/owners.ts`, the service role through
  `getOwnerReader()`, once per request) or `ownersFrom(store)` with the store at hand (the service
  role in Slack, crons and notifications; on a page only for the teammate's own check, which RLS
  answers exactly when they're an admin); the pure rules are in `src/lib/auth/allowlist.ts`
  (`isOwner()`, `readOwnerEmails()`: fail closed, an empty or unreadable table = no owners, one log
  line with no email). A fresh database seeds `owner-1..3@example.com` (MemoryStore starts with the
  same, `PLACEHOLDER_OWNER_EMAILS`); real owners are added by hand in the database only (never
  through the app, never by a migration). `npm run check:personal-emails` (CI `checks`) fails on the
  owner's personal addresses or blocked domains in any tracked file. Super admins (below) are the
  only other admins.
- Slack calls go through the `SlackClient` interface (`src/lib/slack/client.ts`); tests use the fake.
- Slash command: `/kudos` only (Slack's autocomplete offers every registered command, so never register
  another; manifest test). `balance`, `prizes` and `help` are subcommands; copy says `/kudos balance`
  (`*_SUBCOMMAND` in `src/lib/slack/ids.ts`). An older manifest's `/kudos-balance`, `/kudos-prizes` and
  `/kudos-help` are still answered (`SINGLE_PURPOSE_COMMANDS`), never named in copy; any other command
  gets `UNKNOWN_COMMAND_TEXT`. `/kudos` on its own (`plainKudosReply()`, `src/lib/slack/hub.ts`): points
  off = the give form; `giving.canGive` (never "is admin") = the hub (totals, Give Kudos, Redeem prizes,
  My points); otherwise their points and prizes with Redeem buttons and no giving line. The hub's
  buttons re-read the person on every click and reply through `response_url`. `/kudos @person` with no
  message opens the form. The help reply is personal too (`helpAudience()`: the points line from
  `givingFor()`, a Kudos admin link for owners / admins / super admins, no points or prizes lines with
  points off).
- Business logic (recap, MVP, celebrations, parsing) is pure functions with unit tests.
- Default timezone is `Asia/Hebron` (`src/lib/config.ts`). Giving allowances reset per period in
  `KUDOS_TIMEZONE` (monthly on the 1st by default; weekly / biweekly / quarterly / manual too).
  Effective setting = the person's `people_giving_settings` row ?? the company default
  (`src/lib/points/giving.ts`; `points_period_start()` in Postgres mirrors its windows).
- Points math (allowance, balances, holds, spend estimate, redemption status machine) is pure
  in `src/lib/points`; the Postgres functions in `supabase/migrations` enforce the same rules
  transactionally and `MemoryStore` mirrors them for tests and demo mode.
- Ledger, redemption and stock writes go through `service_role`-only Postgres functions, called
  server-side only after the caller is checked (Slack signature, signed-in member, or admin).
  Checkout (web and the Slack redeem modal) calls `kudos_request_redemption()` with a one-time
  key (one checkout, one redemption; the same prize again within 60s is refused; it also checks
  and prices any-amount gift cards and redeem-time answers); only a newly created redemption runs
  `handleNewRequest()` (DMs, approval mode). Bulk points use `adjust_points_bulk()` (all or nothing).
- Effective giving: a missing company default means on / monthly, never off (only an explicit
  switch turns giving off). Slack surfaces pass the settings row to `pointsSnapshot()` /
  `givingFor()`, so `/kudos balance`, the form's picker and help agree.
- Admin > Redemptions: the list's tab and one next step come from `src/lib/redemptions/queue.ts`;
  the row forwards clicks to the prize link except on controls and during text selection. The full actions and history live on
  `/admin/redemptions/[id]`. For things we ship (premium gifts and apparel, `isQueuePrize()`), **Order
  gift** and **Add tracking** on either page link to `/admin/rewards/orders?request=<id>`. Keep both the
  reads and display scoped to that request. Invalid ids give an empty view. The full queue is still
  available via **All orders**. Keep the result of an order step visible on the card and give each step's
  fields their own React keys. Never carry the private order number or cost into the recipient's tracking.
- Custom prizes and donations are redeemed in one step: "Mark redeemed" calls
  `redeem_redemption()` (approved → ordered → delivered in one transaction, spend once; a repeat
  returns `redeemed: false`). People see "Redeemed": status words go through `statusLabel()` /
  `progressSteps()` in `src/lib/points/redemptions.ts`, never `STATUS_LABELS` directly in UI.
  The "This needs to be done manually." note comes with the queue's primary action.
- Full catalog sync: `syncTremendousCatalog()` (`src/lib/fulfillment/tremendous/sync.ts`; rules in
  the pure `planCatalogSync()`, `sync-plan.ts`) from Admin > Rewards > Overview "Sync all gift
  cards" (`syncGiftCardsAction`, `assertSuperAdmin()`) and the daily `/api/cron/tremendous-catalog`
  (`CRON_SECRET`). US-dollar gift cards for the US (`merchant_card` / `visa_card`), except the blocked
  groups (below), become published gift cards at face value (fixed = ceil(value ÷ `dollars_per_point`)), id `catalogPrizeId()`, added
  through `save_prize()`; cards we have get catalogue details through
  `updateCatalogGiftCard()` → `kudos_sync_gift_card()` (row lock; never `is_published`, points,
  amounts or order; name / blurb / picture only on cards the sync added; a picture only added while
  there's none; a hidden card coming back is shown in that same step, `show_again`; only while the
  card still sells the planned product, `expect_product`); at most 6 set amounts per new card; a
  product gone from Tremendous (or an any-amount card now sold only in set amounts) → `hide` in the
  same function (`stock_hidden`, back when it returns). Archived cards are never
  touched or re-added. Off / unconfigured / an error / no gift cards / ≥5 and more than half of the
  visible cards newly gone at once = no writes. The Slack redeem list keeps non-gift-cards in its 100. The
  subcategory is `prizes.gift_card_group` (Rewards `?group=`); the Gift cards tab is A to Z, the All
  view stays in admin order.
- Blocked gift card groups (`settings.blocked_gift_card_groups`, default `food_and_drink`: the
  restaurants aren't kosher; `src/lib/points/blocked-groups.ts`): `planCatalogSync(…, blockedGroups)`
  skips new products of a blocked group (`blocked_group`) and hides any unarchived card in one, never
  showing it again while it's blocked; `setGiftCardGroupBlockAction` (every admin) →
  `kudos_set_gift_card_group_block()` archives the group's cards in the same step, unblocking restores
  none; the sync's new cards go in with their group through `savePrize(…, { catalogGroup })` →
  `kudos_add_catalog_gift_card()`, which refuses one whose group is blocked by then; `blockedCardProblem()` refuses publishing or restoring one. Sync tests that use food cards
  start with nothing blocked.
- Gift card products come from the Tremendous catalog: `loadCatalog()`
  (`src/lib/fulfillment/tremendous/catalog.ts`, server-only, cached an hour, "Refresh catalog"
  reloads; off or unconfigured = no HTTP) and the pure helpers in `catalog-items.ts` (USD,
  gift-card categories, amount checks). Only `prize_denominations.tremendous_product_id` is
  stored. The prize form has one chosen card (`GiftCardProvider` / `GiftCardChooser` in
  `src/components/admin/GiftCardEditor.tsx`: one line "Gift card: X · Change", the list opens in
  place), always sent as `catalogProduct` in new and edit mode and pre-filled from
  `savedGiftCardProduct()`. Any amount: Save uses pick → prize product → the amounts' shared
  product, and keeps the saved amounts untouched; fixed: pick → each amount's own product (the
  prize-level product is cleared). No
  product-ID inputs, "Advanced" or vendor name in the editor (`anyProduct` / `denom.N.product` are
  still read for old forms).
- Admin analytics ranges are `4w` / `3m` / `6m` / `12m` (`src/lib/analytics/ranges.ts`,
  `?range=`; old `?weeks=N` maps to the smallest covering range). Say "Last 6 months", never a
  week count. Chart axis labels come from `axisLabels()` (`src/lib/analytics/axis.ts`).
- Prize order: `prizes.sort_order`, set only by drag and drop on Admin > Prizes
  (`SortablePrizeList`, @dnd-kit) → `reorderPrizesAction(ids)` (`assertAdmin()`) →
  `reorderPrizes()` / `kudos_reorder_prizes()` (exactly the unarchived prizes, all or nothing).
  New prizes and copies go to the end, edits keep their place (the form sends no order).
  `listPrizes()` order drives the shop, `/kudos prizes` and the Slack redeem dropdown.
- Start sidebar reads with page data after sign-in. `loadSidebar()` only requests the badge
  fields for authorized roles. The Requests count uses `listRequestStates()` under the signed-in
  user's RLS, without fetching addresses, notes or order data.
- Navigation progress uses `useLinkStatus` without prefetching. Show a progress cursor immediately
  and announce waits after 150 ms. Category reads restrict the prize
  query to that category. Prioritize the first grid row and main product photo.
  Gallery changes stay in the browser. Reuse a signed photo in memory only after a successful load
  and fresh authorization for the same image and path. Recheck the 30-minute reuse deadline
  on a new signature even when the card stays mounted. Never persist the signed URL.
- Home page lists start short and grow with "Show more" (`?feed=` / `?received=` / `?given=`,
  `src/lib/home/feed.ts`).
- Nav links use `NavLink` (`aria-current="page"`, `isActivePath()` in `src/lib/nav/active.ts`).
- Tab titles: "Kudos – <Page>" (root `ROOT_TITLE`, `src/lib/meta/titles.ts`; home sets none, so it's
  "Kudos"), admin "Kudos – Admin · <Page>" (the admin layout's `ADMIN_TITLE`; `/admin` itself spells
  out "Admin · Analytics"). Every new page exports its own short `metadata.title` (never "Kudos");
  an item's name only through `adminTitleFrom()` / `memberTitleFrom()` (`page-titles.ts`, the page's
  own check first), public pages static. `test/tab-titles.test.ts` walks `src/app`. 404s: our own
  `src/app/not-found.tsx` titles the tab through `metadata` only and never renders a `<title>` (Next's
  built-in 404 view did, so the page had two); an unknown `/admin/…` URL is a root 404, "Kudos – Page
  not found". Never import from `next/dist` (`test/next-internals.test.ts`); `npm run test:built`
  checks the built app's 404s and the signed-out redirect to sign-in (CI runs it after the build).
- Fulfillment goes through the `FulfillmentProvider` interface (`src/lib/fulfillment`);
  `manual` is the default. Tremendous (gift cards, `src/lib/fulfillment/tremendous`) moves a
  redemption only through the same `transition_redemption()` steps (spend once on `ordered`);
  vendor attempts are saved with `record_redemption_provider()` and never change points.
- Test mode (`src/lib/test-mode.ts`) is for the browser tests only: test sign-in
  (`POST /api/test-auth/sign-in`, the `x-kudos-test-secret` header) gives a seeded
  `e2e-…@example.com` teammate (`TEST_USERS`, seeded only by `e2e/seed.ts`, never a migration) a real
  session on the local Supabase, and the Slack client talks to the local fake (`e2e/fake-slack.ts`).
  On only with `KUDOS_TEST_AUTH=1`, a 32+ character `KUDOS_TEST_AUTH_SECRET`, `KUDOS_ENVIRONMENT=test`,
  no `VERCEL`, and a local site, request host and Supabase URL (a public address is refused even when
  `KUDOS_TEST_AUTH_HOSTS` lists it); otherwise the route is a 404. Never
  widen it, and never let it skip the Kudos gate, row level security or the role guards.
- Points off (Settings) must give exactly the Phase 1 behavior: no shop, balances or pickers,
  and attaching points is refused. `KUDOS_OPEN_ACCESS` staging must keep working, and only works
  with `KUDOS_ENVIRONMENT=staging` (refused for `production`, unset on Vercel, or a
  `KUDOS_PRODUCTION_HOSTS` site URL, or an unset / blank `KUDOS_OPEN_ACCESS_EMAIL`: there's no
  default stand-in; `src/lib/open-access.ts`).
- Every Slack payload (slash replies, `response_action` views, `chat.postMessage` / `chat.update`,
  `views.open` / `views.update`, `response_url`) goes through the Block Kit guard
  (`src/lib/slack/blockkit.ts`, inside `WebSlackClient` and `FakeSlackClient`, `slackJson()` for
  HTTP answers): it throws in tests and repairs + warns elsewhere. Never send `value: ""` (omit
  it); clip text with `clip()` (never splits an emoji); a select needs 1–100 options.
- Slack writes are idempotent: kudos save through `create_kudos_once()` keyed by the modal's
  `view.id` / the slash command's `trigger_id`; Events API ids are claimed once
  (`claim_slack_event()`). Handlers answer within `SLACK_REPLY_BUDGET_MS` and finish late saves in
  `after()` (result via `response_url` / DM).
- Admin > Points forms carry a one-time `requestKey` (`adjust_points_once()` /
  `adjust_points_bulk_once()`); a repeat says "Already recorded". Crons claim their week / day
  first (`claimRunMarker()`), and give it back only if posting fails.
- Every person lock in the points functions is `for no key update` (no deadlocks with ledger
  foreign keys); the multi-connection suite `test/db-pg` (needs `KUDOS_TEST_DATABASE_URL`, CI
  has a `postgres:16` service) covers it. New signatures go into new functions (e.g. `…_once()`),
  because tests re-apply older migrations.
- RLS speed: a policy calls role checks as `(select public.is_admin())`, never bare (once per
  statement, not per row: the shop timed out for regular staff). `test/db/launch-hardening.test.ts`
  fails on a bare one in a SELECT policy. Functions that take a column stay as they are.
- Store pages load through `getShopPage(next, read)` (`src/lib/shop/context.ts`: what the page shows,
  the balance, the settings and the role at the same time). Links in lists and the sidebar are
  `prefetch={false}`: every page renders on demand, so each prefetch ran the sign-in check and a read
  (179 for one look at Gift cards). A failed store read shows `RewardsError` with Try again
  (`src/app/{rewards,prizes,redemptions}/error.tsx`).
- List reads page past PostgREST's 1000-row cap (`allRows()` in `supabase-store.ts`); look one
  person up with `getPerson()`. Pages read bounded windows (home: limits + `kudosCounts()`;
  Admin > Points: `pointsBalances()` + windows); the ledger CSV streams.
- Slack guests and other workspaces (`team_id` ≠ `KUDOS_SLACK_TEAM_ID` / `auth.test`) are never
  added or active and can't give or receive kudos; profiles save through
  `upsert_person_from_slack()` (email links only a history-free placeholder).
- Auth is Sign in with Slack only (`signInWithSlack()`, `slack_oidc`), in TS and SQL. One pure gate,
  `kudosGate()` (`src/lib/auth/slack-gate.ts`): a `slack_oidc` identity (read from the identity
  Supabase wrote, never `user_metadata`; `slackSignInsOf()`), Slack-verified email = the confirmed
  account email, the workspace (`KUDOS_SLACK_TEAM_ID`, else `auth.test`, else refuse; a Slack
  failure throws, never signs out; `signInWorkspaceTeamId()`), an active, non-guest, non-bot
  teammate with an email saved with that workspace (`people.slack_team_id`), by Slack id, else by email
  for a row no Slack user is linked to (read through
  the user's own RLS client, `rosterCandidates()`), owners included; the session's email is that
  row's. `getSessionState()`
  (signed out / refused / ok, once per request) and `getSessionUser()` (ok only, or the open-access
  stand-in when signed out) in `session.ts`; the callback runs `gateSession()` and signs a refused
  account out (`signOut({ scope: "local" })`); pages send a refused session to `/auth/refused`
  (signs out only a refused one) → `/not-allowed`; members on admin pages →
  `/not-allowed?reason=admin`; admin routes 403. SQL: `auth_email()`
  (`20261213000100_kudos_slack_signin.sql`) is the same rule (it returns the counted row's email),
  because a session can call PostgREST directly. `src/proxy.ts` sends signed-out GET page visits to
  `/login?next=` except `isPublicPath()` (`/login`, `/auth/*`, `/not-allowed`, `/q/*`, `/api/qr/*`, `/track/*`,
  `/api/slack|cron|cards/*`, static) and `isRouteHandlerPath()` (`/api/*`, the admin downloads,
  which answer 403); the server guards stay the source of truth. `safeNextPath()` refuses control characters,
  whitespace and backslashes. On Vercel sign-in always uses `NEXT_PUBLIC_SITE_URL`.
- Fulfillment: a request keeps the gift card product it was asked for
  (`redemptions.tremendous_product_id`); a completed vendor order stays with its vendor and its
  reference is never replaced; an uncertain lookup of a pending order never unlocks a refund (only
  a `ProviderOrderFinalError` does); vendor attempts are claimed with
  `claim_redemption_provider()`. Apparel stays manual until a Printful adapter exists. The
  Tremendous base URL must be a Tremendous host unless `KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST=1`.
- Kudos types are ONE model (`kudos_types` + `kudos_type_messages` + `kudos_type_gifs`; migration
  `20261216000100_kudos_types_messages_gifs.sql`): title, emoji, card, 1–5 fully prewritten
  messages (no blanks: `checkTypeMessages()` / `looksLikeBlank()` refuse `___`, `[…]`, `{…}`; no
  names), GIF words, curated GIFs, who may use it. Defaults: `src/lib/domain/default-types.ts`
  (15; a test keeps it in sync with the migration; MemoryStore starts with them). Saved with
  their messages in one transaction (`saveKudosType()` → `kudos_save_type()`, security invoker).
  `public."values"` / `kudos.value_id` are legacy, kept and never written; analytics maps an old
  `value_id` through `kudos_types.legacy_value_id`. The Slack form's one `card_type` dropdown
  ("✍️ No type (write my own)" + `usableTypes()` by `typeOptionLabel()`, `dispatch_action`) fills
  the box with the shared `applyTemplate()` rule (`src/lib/kudos/templates.ts`: empty or unedited
  last message → replace; their own words → append after a blank line; their words + the last
  message unchanged at the end → that message is swapped; same message → no-op; 1000 max, emoji
  never split); Another wording (`another_wording`) cycles with `nextMessageIndex()`.
  Picks are acked at once and redrawn with `views.update` (`updateFormForType()`, view hash,
  `hash_conflict` dropped); the box moves to a new `message_<rev>` block on each text change;
  `private_metadata` carries ids only (`typeId`, `msgIx`, `rev`; old `templateId` still read) plus
  the GIF page. Old forms (`message`, `message_<n>`, `card_type`, `points`, `points_custom`) still
  submit. `/admin/templates` and `/admin/values` redirect to Kudos types. No "value" or template
  label in user-facing copy.
- GIFs: curated per type first (`src/lib/gifs`: `curatedCandidates()`, `pageOf()` 3 at a time,
  Shuffle wraps); a GIF service only when `KUDOS_GIF_PROVIDER` is `klipy` / `giphy` AND its key is
  set (`providerEnabled()`; default off = no HTTP at all), with keywords only (`gifQuery()`), a
  hashed customer id (`gifCustomerId()`, `KUDOS_GIF_ID_SECRET`), a 2 s timeout and fallback to
  curated (`selectGifs()` never throws); tests always mock fetch. One host allowlist,
  `isAllowedGifUrl()` (our Storage's `kudos-type-images/gifs/`, our site's `/kudos-gifs/`, the
  services' media hosts). The form's choice is a radio (`gif_choice_<gr>`, "No GIF" first) whose
  value is only an index into the metadata's GIFs (`chosenGif()`, re-checked; `metadataJson()`
  keeps it < 3000); saved after the kudos by `kudos_set_gif()` (service role, the giver, once);
  a GIF problem never blocks a kudos (posts fall back without it; the giver is told). Settings →
  GIFs: `kudos_gif_settings` (the kill switch, Match my message, the bot posts' switches;
  `announcementGif()` picks one from `kudos_announcement_gifs`, never the last one used).
- Rewards manager (`rewards_manager`, migration `20261217000100_kudos_rewards_manager.sql`): handles
  requests and the Order queue only, gives like a member (`hasAdminRole()` stays admin / super
  admin). `authorizeFulfilment()` / `fulfilmentAccess()` / `requireFulfilmentPage()` /
  `assertFulfilment()` (admins or a counted rewards manager) ONLY on `/admin/overview`,
  `/admin/redemptions`, `/admin/redemptions/[id]`, `/admin/approvals`, `/admin/rewards/orders`,
  their actions (`transitionRedemptionAction`, `checkVendorOrderAction`, `sendGiftCardLinkAction`,
  `redeemRedemptionAction`, `claimOrderAction`, `releaseOrderAction`, `recordOrderAction`,
  `shipOrderAction`, `deliveredOrderAction`, `retryOrderDmAction`, `replaceStatusLinkAction`,
  `saveRequestNotificationsAction`) and `GET /admin/export/redemptions`; everything else keeps
  `requireAdminPage()` / `assertAdmin()` (`test/admin-layout/rewards-manager-access.test.ts` walks
  every admin page and action). The admin layout lets them through only on `isFulfilmentPath()`
  (the path from `src/proxy.ts`'s `x-kudos-path`; none = admins only). Those pages read settings and
  the ledger with the service role after the check (RLS: `can_fulfil_rewards()` reads only on
  redemptions, prize_sourcing, gift_orders, direct_gifts and the prize tables, never settings).
  Request DMs and Slack Approve / Decline / Mark redeemed: `listRequestHandlers()` /
  `requestHandlerBySlackId()` (`isRequestHandler()`); challenge claims, QR notes and the low
  balance alert stay on `listRedemptionAdmins()` / `isRedemptionAdmin()`.
- Request notifications (`notifyRequestHandlers()`): handlers minus the requester minus who turned
  that channel off (`kudos_notification_prefs`, no row = all on; `requestRecipients()`), Slack DM with an
  "Open the request" link button (`kudos_home_link_request`) and email through Resend
  (`src/lib/email`: `mailerFromEnv()`, off unless `KUDOS_EMAIL_MODE=send` + `RESEND_API_KEY` +
  `KUDOS_EMAIL_FROM`; "log" logs ids only (never names, subjects or addresses); tests mock fetch; never codes, costs or buy
  links; one recipient per email, an idempotency key). Reminders: hourly
  `/api/cron/request-reminders` (`runRequestReminders()`, `src/lib/redemptions/reminders.ts`): after
  `KUDOS_REQUEST_REMINDER_HOURS` (24) in a needs-action stage, once per request and stage
  (`claimRequestReminder()` = `kudos_claim_request_reminder()`, a 10-minute lease, then
  `markRequestReminderSent()`; given back at once only when it reached nobody and something failed), never on
  Fri / Sat in `KUDOS_TIMEZONE`; a reminder DM carries only "Open the request" (it isn't remembered or
  redrawn); a run starts nothing after `RUN_BUDGET_MS` and gives a reminder up (and its claim back)
  after `REMINDER_TIMEOUT_MS`, inside the route's 60 s.
- Weekly requests digest (`runRequestsDigest()`, `src/lib/redemptions/digest.ts`; Mondays,
  `/api/cron/requests-digest`): one email per handler with `requestDigest` on (their own switch on
  Overview), `digestFor()` = what needs action + handled in the last 7 days, never the reader's own
  requests; nothing to report = no email. No mailer = `off`, nothing claimed. The week is claimed
  first (`lastRequestsDigestWeekStart`, `claimRunMarker()`) and given back only when nobody could be
  emailed; switches that can't be read stop it before the claim. Email pieces: `src/lib/email/layout.ts`.
- Roles: `people_giving_settings.role` (`member` / `rewards_manager` / `admin` / `super_admin`; it replaced the
  PR #10 `is_super_admin` flag in `20261117000300_kudos_roles_and_giving_mode.sql`), set in
  Admin > People by `setRoleAction` (`assertSuperAdmin()`). A role counts only for an active,
  non-guest, non-bot teammate (`countedRole()` / `countedGiving()` in `src/lib/points/giving.ts`;
  `is_admin()`, `is_super_admin_user()` and `create_kudos_with_points()` in SQL). Owners =
  the `admin_allowlist` table: super admin permissions (`AdminUser.access === "owner"`),
  but their giving follows their own row's role. Admin and super admin get Kudos admin
  (`requireAdminPage()` / `assertAdmin()`: allowlist, then the role through the caller's own
  store, fail closed; never `isOwnerEmail()` alone, use `isAdminUser()`). Super admins give
  unlimited points (`EffectiveGiving.unlimited`, `AllowanceSummary.unlimited`; show
  `UNLIMITED_GIVING_TEXT`, never the numbers). Only owners and super admins change limits, per-
  person giving, resets, roles, the giving mode and points by hand (`adjustPointsAction`,
  `bulkAdjustPointsAction`): actions call `assertSuperAdmin()` (pages use
  `canManageGiving(user)` and don't render those controls, sections or any "only super admins"
  note for regular admins: People without role controls, Points with only Balances, Settings
  without Point giving / limits / Prize requests / Reset allowances; `test/roles-ui.test.ts`);
  the database checks `is_super_admin_user()` (RLS on `people_giving_settings` and on `people`
  writes, since roles are matched through the people row; the
  `settings_giving_guard` trigger on the settings row's giving columns). `savePersonGiving()` never
  writes the role and `setRole()` writes only it.
- Giving mode: `settings.giving_mode` (`everyone` default / `admins_only`; labels
  `GIVING_MODE_LABELS`, exactly "Admin-only point giving" / "Everyone point giving"). It goes into
  `effectiveGiving()` through the defaults (`GivingDefaults.givingMode`, from the settings row or
  `points_config()`), so the Slack form, `/kudos balance`, help, the home card and Admin > Points
  agree: in admin-only mode a member can't give (`EffectiveGiving.adminsOnly`), admins keep their
  own rules, super admins stay unlimited. A member's slash points go without points with
  `ADMINS_ONLY_POINTS_LEFT_OFF_TEXT` (the giving-off behavior); `create_kudos_with_points()` refuses
  them too.
- The points fields: block `points` / action `value` (the presets) is an `external_select` filled by
  `POST /api/slack/options` (`pointsFieldOptions()`, Slack's Options Load URL =
  `message_menu_options_url`; signature checked, read-only, the role from the store, nothing typed
  logged). `pointsChoices()` / `pointsOptionLabel()` / `pointsTotalText()` (`src/lib/points/entry.ts`)
  decide what it lists. Super admins also get a plain `number_input` under it for any amount (block
  `points_custom`, 1..`MAX_POINTS_PER_PERSON` = 100,000; what's typed there wins, and the line says so
  when a preset is picked too; their preset field isn't `optional`, so Slack never labels points
  "(optional)") and see dollars; regular admins and members get presets they can afford
  (allowance ÷ people) and points only, never "$", no rate, no typing wording. The total line
  (`points_value`, 2+ people and an amount) is `giftCardValueText()`-style with dollars for super
  admins, "You'll have N left." for others; redrawn on `dispatch_action` from the field and the
  recipients (`updateFormForPoints()`). `chosenPoints()` checks both values; forms opened before the box still
  send. `/kudos` `+N` is any amount for super admins (`parseKudosCommand(…, { anyAmount })`).
  Who may give a non-preset amount is the counted role on save (`checkGive()` `unlimited`,
  `prepareKudos()`, `MemoryStore`, `create_kudos_with_points()`), never the form.
- Gift card codes are sealed with `sealGiftCode()` / read with `openGiftCode()`
  (`src/lib/points/gift-codes.ts`, `KUDOS_GIFT_CODE_KEY`); an unreadable one is never shown or
  sent. CSV exports never include street, postal code or phone.
- Redemption approvals (`src/lib/redemptions/approvals.ts`, `notify.ts`): a request still
  `requested` is approved or declined only through `kudos_act_on_redemption()` (row lock; a second
  click gets `acted: false` + who acted), from Slack buttons and the site alike. Every admin
  message about a request is saved in `redemption_admin_messages` and redrawn with
  `refreshAdminMessages()` after any change. Who gets them and who may click: `listRequestHandlers()`
  / `requestHandlerBySlackId()` (owners, or a counted rewards manager / admin / super admin role
  with an email; never members, guests or bots), checked before any write. Slack clicks are acked at once and
  handled in `defer()`; replies go through `response_url`.
- Approval modes: `settings.redemption_approval_mode` (`manual` / `auto_notify` / `auto_silent`;
  `approvalPlan()`), changed only by super admins and owners (`saveRedemptionSettingsAction`,
  `settings_giving_guard`). `gift_card_approval` is no longer read. Gift cards auto-approve only
  while Tremendous is on. The Requests banner describes the current setting. Only an actual
  approval with `decided_by = 'auto-approve'` gets an Auto-approved label on the fulfillment
  list and detail. Member views and the digest retain Approved. Views never approve.
- Any-amount gift cards: `prizes.amount_mode = 'any'` with a range and a prize-level
  `tremendous_product_id`; points = ceil(amount ÷ `dollars_per_point`) (`pointsForAmount()` in
  `src/lib/points/amounts.ts`, integer maths; the database prices it again). The most they can
  claim is `maxClaim()` (min(card max, floor(points × rate ÷ 100) cents)), shown as
  `maxClaimHint()` on the prize page, checkout and Slack modal (prefilled there); over it
  `amountOverBalance()` names the max (Slack inline error, the checkout action re-checks). Redeem-time questions
  are `prizes.questions`, answers `redemptions.answers` (`checkAnswers()` mirrors the database).
- `SECURITY DEFINER` functions (security pass, `20261209000100_kudos_security_pass.sql`,
  `SECURITY-PASS-TODOS.md`): a fixed `search_path`, never executable by `public` or `anon`. One that
  `authenticated` may execute must refuse the wrong caller on its own (role or membership checked
  inside; a member can call it straight through PostgREST with any arguments), and only when the
  app calls it with a user session or an RLS policy uses it; otherwise service role only, with the
  caller checked on the server first. `test/db/security-pass.test.ts` pins the 28 the advisor listed
  and every Kudos foreign key's index.
- Cancel: status `cancelled`, only by the requester while `requested`, through
  `kudos_cancel_redemption_for()` (service role; the person the server matched: the web's signed-in
  teammate through `cancelOwnRedemption()`, the verified Slack user, demo); refund and restock once.
  `kudos_cancel_redemption()` (the member-session variant) is service role only since the security
  pass; nothing calls it.
- Low balance alert: `checkLowBalance()` (`src/lib/redemptions/balance.ts`) after gift card orders
  and in the daily cron; `kudos_low_balance_check()` alerts once per drop below
  `settings.low_balance_threshold`. Never with Tremendous off.
- Round 1 premium gifts: type `premium_gift` (category `premium_gifts`). Member-visible: `prizes`
  (+ `sale_point_cost` / `sale_ends_at`; a sale is on while `isSaleActive()`; `stock_hidden` is set
  only by price checks (premium gifts) and the catalog sync (gift cards) and hides the row from members through RLS). Admin-only (RLS, no anon grant):
  `prize_sourcing`, `prize_price_checks` (append-only), `prize_price_reviews`, `gift_orders`,
  `direct_gifts`; never put their fields in member pages, Slack member views or member JSON. Points
  rule: `premiumPoints()` in `src/lib/points/premium.ts` = `kudos_points_for_cost()` (integers,
  round up to 5; markup `settings.premium_markup`, super admins only via `assertSuperAdmin()` and
  `settings_giving_guard`). Price jumps only open a review (`kudos_record_price_check()`); points
  change only by an admin (`setGiftPoints()` / `kudos_set_gift_points()` with a reason when not the suggestion, or accepting a
  review). Direct gifts never touch the ledger. Spend report: `spendReport()`
  (`src/lib/premium/spend-report.ts`); the old platform's price is `compare_coins` (never name the
  other product in user-facing files). The starter shelf's five seed migrations are generated by
  `npm run seed:premium` from `src/lib/seed/starter-shelf.json` (`SHELF_MIGRATIONS`; below).
- Order queue and tracking (migration `20261228000100_kudos_order_tracking.sql`; `MemoryStore` mirrors the
  SQL): requests and direct gifts share one path, `{ kind: "request" | "direct", id }`. Claim
  (`kudos_claim_order()`, one open claim in `kudos_order_claims`; no expiry; released by the claimant or a
  full admin who says nothing was bought) → `kudos_record_purchase()` (the claimant only: store, order
  number, price; one spend; over the points value it saves nothing until acknowledged) →
  `kudos_ship_order()` (carrier + number and/or link, replaced as a set) → delivered (only from shipped).
  Every one locks the order's own row first. `transition_redemption()` refuses to skip any of it for things
  we ship, and to decline a claimed one; the older `kudos_record_gift_order()` / `kudos_ship_gift()` / direct
  gift versions only refuse. Points value: `src/lib/premium/price-value.ts`, always 10 points = $1 from the
  order's own points (a direct gift: `activePointCost()` now), whole cents, a warning only.
- Tracking is by hand: never call or poll a carrier. `src/lib/premium/tracking.ts` (`CARRIERS`,
  `trackingLink()`, `parseTracking()`): Amazon and Other need a shareable link; private Amazon pages and links
  with the order number are refused, in SQL too (`kudos_private_amazon_link()`). Only `kudos_ship_order()` sets the
  tracking of things we ship; it also sets `tracking_confirmed`, and an older link without it stays off the public
  page until an admin replaces the tracking (shipped orders only).
- Public status page `/track/<token>` (`src/lib/premium/status-link.ts`): 32 random bytes in
  `kudos_status_links` (server only), found by SHA-256; `kudos_status_by_hash()` returns only a first name,
  the item, the stage dates and the tracking (`firstNameOf()` = `kudos_first_name()`: "Levi, Dana" is Dana). Never add a field, the member header, or logging of a
  token. Ends 90 days after delivery; replacing revokes; every bad link is the same 404. Links are built from
  `appLink()` only.
- Stage DMs for things we ship are only `sendOrderDm()` (`src/lib/redemptions/order-dm.ts`): each stage adds
  its row to `kudos_order_dms` in its own transaction (so one nobody sent still shows), the send claims it, at most one
  per order and stage, a failure kept for **Send the DM again**, also after the order moved on (`OrderDmStates`). Never the
  address, instructions, order number, cost or points in one.
- Delivery details (`src/lib/address`): `checkDelivery()` (US only; the state against the ZIP's first three
  digits, `zip.ts`, made from public data) runs in the browser and on the server, `kudos_clean_delivery()`
  again in SQL. Every form is `DeliveryForm` (or the Slack modal): `reviewDelivery()` writes
  `kudos_address_checks` (who + salted hashes, never the address), and `confirmDelivery()` accepts only
  exactly what was reviewed, by the same person, within 2 hours (`submittedDelivery()` also needs `addressIsRight` for an
  unconfirmed one). Google Address Validation only with
  `KUDOS_GOOGLE_ADDRESS_VALIDATION_KEY` (street, city, state and ZIP; 3 s; no `enableUspsCass`; its answer never stored
  or logged); anything wrong = `format_only`. Tests use a fake fetch, the browser tests
  `e2e/fake-google.ts`.
- Saved addresses: `kudos_saved_addresses`, read by the person and full admins only (never
  `can_fulfil_rewards()`), written only by service-role functions for the person the server matched. The first
  shipped order saves it in the checkout's own transaction (`kudos_place_redemption()`); later ones only with
  "Update my saved address". An admin's direct gift address never reads or writes it. With none saved, forms start from `lastShipping()`. Orders keep their own copy.
  Addresses, phones and gate codes stay out of logs, Slack messages and CSV exports.
- Amazon is never requested (`isAmazonHost()`, `src/lib/premium/amazon.ts`): `runPriceCheck()` skips those
  gifts with no history row and `fetchProductPage()` stops before connecting, on every redirect too. Any new
  server-side fetch of a buy link needs the same check. Backup links (`prize_sourcing.backup_buy_url`) are
  never Amazon and never checked.
- Daily price and shipping check (`runPriceCheck()`, `src/lib/premium/price-check.ts`; daily
  `/api/cron/price-check`): published, unarchived premium gifts with a buy link, longest unseen first,
  5 at a time, none started after `PRICE_CHECK_BUDGET_MS`. `fetchProductPage()` (`fetch-page.ts`:
  https public hosts only, each redirect too; DNS is checked in the connection's own lookup,
  `publicLookup()`; 8 s, 3 MB, says who it is, never retries a refusal) → `readProductPage()`
  (`price-page.ts`, pure, linear scans only, lists walked only through `itemsOf()` (`MAX_STEPS`): JSON-LD offers, and product meta tags only when there are
  none; several prices, a price not said to be in USD or no price = a reason, never a guess; no AI) →
  `recordBotPriceCheck()` → `kudos_record_bot_check()`, which goes through
  `kudos_record_price_check()` as `bot`: reviews wait for an admin, the same waiting or dismissed price
  isn't raised again, points and the regular cost never change, and a gift an admin marked discontinued
  stays discontinued. `manual` = the page couldn't be
  read: history plus `bot_result` / `bot_note`, what was known stays; `needsManualCheck()` (a recorded
  price counts for `MANUAL_CHECK_DAYS`). Shipping changes sit in `shipping_was_cents` until
  `ackShippingChangeAction`. Tests use `test/fixtures/price-pages`, never the network.
- Rate wording: always `rateRuleText()` ("10 points = $1"), never "each point is $0.10".
- Kudos type cards: `prepareKudos()` re-checks the type with `isKudosAdminPerson()` and
  `kudos_set_type()` checks again after the save. The card picture is
  `/api/cards/<kudos.card_token>` (`next/og`, public, unguessable); the GIF goes under it; posting
  falls back without the GIF, then to the plain card, without `NEXT_PUBLIC_SITE_URL` or when Slack
  refuses an image.
- Slack App Home: `app_home_opened` → `publishHome()` (`src/lib/slack/home.ts`, Block Kit surface
  "home"); "Give Kudos to All" is a channel shout-out, not a kudos.
- Gift photos: `prize_images` in the private `kudos-prize-images` bucket, at most
  `MAX_IMAGES_PER_PRIZE` (6) real photos (the `/prize-placeholders/…` seed row doesn't count and is
  removed by the first real photo, `dropPlaceholderPhotos()`); rules in `src/lib/points/prize-photos.ts`
  (type sniffed from the bytes, `MAX_UPLOAD_BYTES_PER_REQUEST` per request under the 4 MB
  `serverActions.bodySizeLimit`). Gallery writes (`src/app/admin/prizes/photo-actions.ts`,
  `assertAdmin()`, the admin's RLS store): one photo per request, `reorderPrizeImages()` only with
  exactly that prize's ids, alt per photo. The import (`/admin/rewards/gift-shelf/import`,
  `assertSuperAdmin()`, one gift per request, `src/lib/premium/photo-import.ts`) matches
  `prize_sourcing.seed_key`, premium gifts only, skips gifts with real photos (`realImages()`: uploaded, linked or
  bundled) unless Replace. Uploaded photos are never committed. The only photos in the repo are
  `public/prize-photos/<seed key>/01.jpg` (the 64 gifts added since Dec 28, 2026; `shelfPhoto()`; a public
  path), shown through `prize_images.url`.
- Rewards store (`src/lib/shop/storefront.ts`, pure): `/rewards` and `/prizes` are the home
  (`StoreHome`: the balance in points only (`StoreBalance`, never dollars; gift cards keep their dollar
  amounts), category links from `categoryTiles()` (members: non-empty only; admins all, "Empty"), brand
  tiles from `homeBrands()` (most rewards in the shop first, 8), one `StorePillBar`, then every reward in one
  `StoreGrid`). Every choice on the home is a link from `homeHref()` and stays on `/rewards`; the chosen
  pill or tile links to itself off. `SORT_PILLS`, `brandPills()` (6 of what the other filters leave, plus the
  chosen one), More brands (`StoreMenu` / `BrandList`); forms keep the rest with `hiddenFields()`. No "most
  redeemed": members can't read others' redemptions. Categories are static folders `/rewards/<slug>`
  (`CATEGORY_SLUGS`, hyphens) beside `[id]`, plus `/rewards/all` and `/rewards/featured`
  (`StoreCategoryView` / `StoreFeaturedView`; links through `storeHref()`). Every card is `RewardCard`, all
  one size (`grid-auto-rows: 1fr`). Old links with a `?category=` redirect via `legacyShopHref()`.
  New = `newPrizeIds()` (30 days, a gift card by its brand's first card); `prizes.is_featured`
  (`Prize.isFeatured`) is set only by `setPrizeFlagsAction` feature / unfeature (`assertAdmin()`).
  `?sort=featured` stays the admins' drag order. Styles are `.store-*` only.
- Product page: `/rewards/[id]` (`PrizeDetailView`; `/prizes/[id]` is a 308 to it; checkout stays at
  `/prizes/[id]/checkout`). Reads only `prizes` / `prize_images`. Descriptions are plain text
  (`parseDescription()` / `formatDescription()` in `src/lib/points/description.ts`: blank-line
  paragraphs, `- ` highlights, 2000 chars). Rewards `?sort=` (`parseShopSort()`, `sortPrizes()`)
  and `?view=brand` (`groupByBrand()`), carried by `shopHref()` in `catalogue.ts` (`storeHref()` on the store's category pages).
- The starter shelf (`starter-shelf.json`) is the catalog after every migration: `batch` first (30) /
  added (18) / expansion (46). To change a gift, edit it there and add a new migration; never change an
  applied file: put the value it was made with in the gift's `seeded` (`seed_description` for the first 30).
  `description` is the member copy (no buying details); `questions` asks for a size where there are sizes
  (editable on the prize page; the answer shows in the Order queue; `needsAnswer()` keeps such a gift out of
  direct gifts, which ask nothing). A `backup_buy_url` is confirmed or left out, never Amazon, never
  the buy link. The Dec 30 migrations apply once per gift, marked by their price check.
- Store filters (`src/lib/points/catalogue.ts`, `src/components/shop/StoreFilters.tsx`): `?brand=`
  (`knownBrand()` against the page's own rewards, any case and spacing; unknown = ignored) and
  `?product_type=` (the home, All rewards and Premium gifts; `gift_cards` is one of its values where categories
  mix, `STORE_TYPES` / `storeTypeOf()`). `prizes.product_type` is one of
  `PRODUCT_TYPES` (`src/lib/points/product-types.ts`; the table's check has the same list), for things
  we ship; read it with `productTypeOf()` (sized clothing without one is Apparel). A choice's count is
  what picking it would leave with the other filters on. Pills and Clear all: `activeFilters()` /
  `CLEAR_FILTERS`. The tier is a buying detail (`prize_sourcing`): never on a card.
- Navigation: the left sidebar (`Header` → `Sidebar`), items in `src/lib/nav/sidebar.ts`
  (`memberNav()`, `requestsNav(access)`, `adminNav(access)`, `moreSettings(access)`; `superOnly`
  items for owners / super admins only). Admin: Overview, then five groups with stable ids
  (`ADMIN_GROUP_IDS`: people / recognition / rewards / reports / settings); folded pages light their
  parent through `also`, exactly one item lit (`litHref()`; the main list's Requests is a
  `shortcut`). Collapsed groups: the `kudos_sidebar` cookie (`src/lib/nav/sidebar-memory.ts`,
  `<sidebarUserKey()>:<id>,<id>`, never the email), read by the async `Header` on the server
  (`savedCollapsedGroups()`); the current page's group shows open without saving it. The Requests
  badge counts `needsAction()` server-side (`requestsNeedingActionCount()`, no badge on a failed
  read), never for members. Page tests render through `test/render.ts` (`renderHtml()`, async
  components). Keep old URLs working (`/prizes`, `/redemptions` render the shared views).
- Surveys (`src/lib/surveys`, migration `20261130000100_kudos_surveys.sql`): kinds custom /
  pulse (eNPS + categories, monthly / quarterly) / onboarding (Day 7/30/60/90 from the work
  anniversary start date in `KUDOS_TIMEZONE`, only people who started on or after launch, always
  attributed). Rules are pure (`rules.ts`: `checkSurveyAnswers()` mirrors
  `kudos_submit_survey_response()`, `surveyProblem()` mirrors `kudos_save_survey()`, `enpsOf()`,
  `categoryAverages()`, `resultsLock()`; `schedule.ts`: `dueRounds()`, reminders, closes) and
  `MemoryStore` mirrors the SQL. Sending is `runSurveys()` (`deliver.ts`): the daily
  `/api/cron/surveys` (run marker `lastSurveysDate`) and a launch (`after()`, one survey); the
  invite insert is the DM claim (an invite with no DM is retried by a later run). Slack:
  `kudos_survey_start` (value = round id) opens a Loading modal, then the survey
  (`src/lib/slack/surveys.ts`; eNPS `static_select`, `private_metadata` = the round and question
  ids only), checked per click; the site fallback is `/feedback/surveys/[roundId]` (person from the
  sign-in). Both forms carry their question ids and send every one (blank = null): a form opened
  before the questions changed is refused (`sameQuestionSet()`, and the database's unknown-id check),
  never saved without its answers; a save that sends the same questions keeps their ids. Answers
  only through `kudos_submit_survey_response()` (service role; completion → response → answers →
  reward, once per person per round); results only through `kudos_survey_results()` (admins).
  Survey config writes go through `kudos_save_survey()` / `kudos_set_survey_status()` /
  `kudos_close_survey_round()` with the admin's own session (`assertAdmin()`; a reward needs
  `assertSuperAdmin()` and `is_super_admin_user()`).
- Survey anonymity (hard rules, each tested): an anonymous response row has no person, Slack id,
  time or key and nothing joins it to completions, invites, the ledger or event receipts; nobody
  signed in selects anonymous response / answer rows (no policy); anonymous results stay locked
  until the round is closed (`closed_at` set by `kudos_close_survey_round()`, which waits for
  answers in progress; never on the clock alone) AND has ≥ `survey_min_responses` (never below 3);
  anonymity can't change once a round exists; answering locks person → survey → round (`for no key
  update`, `for share`, `for share`), and survey functions trust only the service role by the
  `role` setting / JWT claim (never `auth.uid() is null`); admin pages show
  counts, never names, for anonymous surveys; never log, store or echo answers (errors: ids and the
  error's name only); onboarding is always attributed; anonymous exports are totals only.
- Ledger kind `reward` (`source` survey / award / challenge, `source_id`; a survey's is the round id,
  never a response id): company-funded, positive, never from an allowance; counted like a positive
  adjust in `balanceOf()` / `lifetimeReceived()` / `points_available()` / `points_balances()`, not
  in the leaderboard; labelled "Survey reward: <title>" (`rewardLabels()`); the reward field is for
  super admins and owners only and nothing is paid while points are off.
- Spot awards and challenges (migration `20261130000200_kudos_awards_challenges.sql`; pure rules in
  `src/lib/awards/rules.ts` and `src/lib/challenges/rules.ts`, `MemoryStore` mirrors the SQL). Awards
  create points, so `kudos_save_award()` / `kudos_set_award_state()` are super admins and owners only
  (`assertSuperAdmin()`, `is_super_admin_user()`); admins and super admins always give, members only
  when delegated (`kudos_award_givers`). Giving is only `kudos_give_award()` (service role, the award
  row `for update`; the budget is a count per period from `kudos_award_period_start()` =
  `awardWindow()`, never stored; the view id / form key makes it once; recipient counted and not the
  giver; reward ledger row `source` award = the grant, only with points on). Grants are append-only
  (only the Slack card is added once). Cards and DMs: `announceAward()` (no points on the public
  card). Challenges: admins (`kudos_save_challenge()`; a change of points needs a super admin);
  claims only through `kudos_submit_challenge_claim()` (person `for no key update` → challenge
  `for share`; window on the database clock, audience = everyone or `kudos_challenge_groups`,
  per-person limit counts waiting + approved, evidence rules, a file path only under
  `claims/<their id>/`) and reviews only through `kudos_review_challenge_claim()` (claim
  `for update`; `acted: false` + who on a second click; no self-review; reject needs a reason; one
  reward per claim); reviewer DMs in `kudos_challenge_admin_messages`, redrawn by
  `refreshClaimMessages()`; reviewers = `listRedemptionAdmins()` minus the claimant. Evidence files:
  the private `kudos-challenge-evidence` bucket, `checkEvidenceFile()` sniffs the bytes (PNG, JPEG,
  WebP, PDF; 3.75 MB on the site), the server uploads with the service role after the sign-in
  check, Slack never links a file. Groups: `kudos_groups` (Admin > People > Groups, counted people
  only). Points off = no points words and no ledger rows. The daily `/api/cron/challenges` (run
  marker `lastChallengesDate`) ends challenges past their end date, redraws posts of challenges
  ended or archived in the last week, posts missing announcements and DMs reviewers about waiting
  claims with no saved reviewer DM (10+ minutes old).
- QR code recognition (migration `20261130000300_kudos_qr_recognition.sql`; pure rules in
  `src/lib/qr`, `MemoryStore` mirrors the SQL). Branding: `settings.brand_*` (Admin > Settings >
  Branding, every admin; `parseBrandForm()`, colours `#rrggbb`; the logo is sniffed by `checkLogo()`
  (PNG / JPEG / WebP ≤ 1 MB, never SVG) into the private `kudos-branding` bucket with the admin's
  own session; QR images are dark on white: `qrColors()`). Codes (`kudos_qr_codes`, admins,
  `kudos_save_qr_code()` / `kudos_rotate_qr_code()` / `kudos_set_qr_code_active()`; tokens are
  `newQrToken()` (32 random bytes), shown only in the URL; external codes are always moderated).
  The public routes (`/q/[token]`, `POST /api/qr/[token]/people`, `submitQrAction`) are untrusted:
  `resolveQrCode()` is the only read before the code is known to be active (`getQrStore()`, the
  service role; anything else = the one generic "This code isn't active" page); same origin
  (`isSameOrigin()` / `allowedOrigins()`); rate limits through `kudos_qr_take()` (`QR_LIMITS`;
  `clientRules()` per client per code, then `codeRules()` per code, counted only after the honeypot
  (`HONEYPOT_FIELD`), the signed form token (`checkFormToken()`, 3 s – 2 h, its nonce is the
  one-time key; the picker sends it too, `minAgeMs: 0`), the spam block (`qrClientBlocked()`) and
  Turnstile; the client is `clientHash()`, an HMAC of `clientKey()` (IPv6 by /64) with
  `KUDOS_QR_HASH_KEY`, never the IP, or `personClientHash()` for a signed-in teammate on an
  internal code); Turnstile on visitor forms when both `KUDOS_TURNSTILE_*` keys are set
  (`verifyTurnstile()`, fails closed, tests mock fetch); the picker returns ≤ 8 `{id, displayName}`
  (+ avatar on internal codes) once a typed word has 2 letters (`pickerQuery()`), never emails,
  titles, Slack ids or the list. Saving only through `kudos_qr_submit()` (code `for share`, scope,
  ≤ 5 people, ≤ 1000 characters, ≤ 2 links and none in the name or organization, control
  characters, a teammate's note ≤ 3000 characters once Slack-escaped, the 24 h spam block); internal
  codes need the signed-in counted teammate (`qrTeammate()`), never yourself, and save a kudos with
  source `qr` and no points (or queue it when moderated). Moderation only through
  `kudos_qr_moderate()` (row lock, `acted: false` + who, no self-moderation, no approving once
  someone on the note has left; approving a teammate's note makes the kudos), from the QR inbox (`moderateQrAction`) or Slack (`handleQrButton()`,
  `defer()`); moderator DMs in `kudos_qr_admin_messages`, redrawn by `refreshQrMessages()`;
  moderators = `listRedemptionAdmins()` minus the sender. Every visitor or QR text sent to Slack goes
  through `slackSafe()` / `slackSafeName()` (mirrors `kudos_qr_slack_safe()`); a visitor's email is
  never shown to members or in Slack. Approved visitor notes: `visitorCard()` once
  (`kudos_qr_set_post()`; a losing duplicate is deleted), `visitorDm()`, Feedback and the Home feed
  (`listVisitorRecognitions()`). The daily `/api/cron/qr-recognition` (run marker `lastQrDate`)
  prunes rate events older than 2 days, DMs moderators about untold notes and posts approved visitor
  notes whose channel post failed (a week, the card only; "Shared" only once a post is saved).
- Celebrations, the weekly reminder, segments and the report (migration
  `20261201000300_kudos_celebrations_export.sql`; pure rules in `src/lib/celebrations`
  (`prefs.ts`, `upcoming.ts`, `rewards.ts`), `src/lib/reminders/schedule.ts`,
  `src/lib/analytics/segments.ts`, `src/lib/analytics/report`; `MemoryStore` mirrors the SQL).
  Birthdays are month and day only: `parseBirthday()` refuses a year (Admin > People, the CSV
  import's row error), `kudos_celebrations_birthday_no_year_check`, and nothing shows or exports a
  birth year or an age. Opt-outs (`kudos_celebration_prefs`, no row = both on; `isPosted()`) hide a
  person from the post, its DM, the reminder's upcoming lines and the report's birthday column,
  never from onboarding surveys and never from celebration points. A teammate's own birthday and
  switches: `/me/celebrations` through `ownCelebrations()` (their session's `kudos_*_my_*`
  functions; demo / open access: `celebrationsFor()` with the person matched on the server) and
  the App Home buttons (`toggleCelebrationPost()`, `kudos_set_celebration_prefs_for()`). The daily
  run (`runDailyCelebrations()`): counted teammates only; a failed opt-out read posts nothing and
  gives the day back (never fails open; the reminder too); after the post (cron only) points through
  `kudos_grant_celebration_reward()` (service role, person `for no key update`, once per person /
  kind / year, nothing while points are off; `birthday_points` / `anniversary_points` for super
  admins and owners only: `canManageGiving()` + `kudos_settings_celebration_points_guard`); what a
  day owes is recorded only after its post (`kudos_celebration_days`, amounts frozen then) and
  every cron run pays what's unpaid from the last `REWARD_CATCH_UP_DAYS` recorded days (never a
  day still posting or whose post failed), then the optional DM; test mode posts only. The weekly reminder (`runKudosReminder()`, daily
  `/api/cron/kudos-reminder`): only on `kudos_reminder_weekday` in `KUDOS_TIMEZONE` (default 4 =
  Thursday), week marker `last_kudos_reminder_week_start` claimed first and given back on failure;
  Give kudos is `GIVE_KUDOS_ACTION_ID`; DMs only to counted teammates who gave nothing this week,
  each claimed with a 5-minute lease (`kudos_claim_reminder_dm()`) and marked sent after Slack takes
  it (a refused one gives its lease back), a few at a time; later runs that week, and the next
  week's first day (not when it's the reminder day), send the rest, only for a week whose DMs are
  owed (`last_kudos_reminder_dm_week_start`, saved right after its post) or that has DM rows. Segments: any of the groups, people who left only with
  `include_inactive`, a kudos counts when the giver or any recipient is in it
  (`kudosForSegment()`); admins only (`kudos_save_segment()`). The report
  (`/admin/export/report`, `assertAdmin()`, no-store): never codes, links, addresses, evidence,
  claim notes, visitors' emails, client hashes or birth years; anonymous surveys only as
  `kudos_survey_results()` totals of unlocked rounds (closed and ≥ min responses, re-checked with
  `resultsLock()`), "locked" with no numbers otherwise, a completion count only, never
  segment-filtered; every text cell through `neutralizeFormula()`; ≤ 100,000 rows a sheet; every
  download writes `kudos_export_log` first through `kudos_log_export()` (no data) or sends
  nothing. Old export URLs stay as they were.
- Kudos Coach connector (migration `20261218000100_kudos_coach_connector.sql`; `src/lib/coach`,
  `src/lib/dates`): the MCP server `/api/mcp` (`handleMcpPost()`, Streamable HTTP, JSON answers,
  stateless; `initialize` / `ping` / `tools/list` / `tools/call`; GET / DELETE 405) for the outside
  "Kudos Coach" bot. Order per request: Origin (the site's or none) → `Authorization: Bearer
  kudos_coach_…` (`bearerToken()`, `hashToken()`, `kudos_bot_auth()`, `sameHash()`; 401 with no
  detail) → `kudos_bot_take()` (`BOT_LIMITS` 60 / minute, 1,000 / day; 429) → the body (64 KB) →
  the method; every request logged with `kudos_bot_log_call()` (an argument summary, never text or
  the token; refusals capped). Only then the service role (`getCoachStore()`). Tokens are made in
  Admin > Settings > Kudos Coach (`createBotTokenAction`, `assertAdmin()`; 32 random bytes, only the
  SHA-256 and the first characters stored, shown once, never logged or in a URL); scopes `read` /
  `draft` (a missing scope = a tool error, logged "denied"). Tools in `COACH_TOOLS` (schemas checked
  by `checkArgs()`): five read tools (points only: never "$", costs, codes, emails or Slack ids;
  birthdays month and day only; opt-outs left out) and two draft tools whose ONLY write is
  `kudos_coach_create_draft()` (idempotency key, 50 waiting per bot). An announcement may carry one
  `gif_url` (`checkGifUrl()` in `src/lib/coach/gif.ts`: https, media*.giphy.com / i.giphy.com /
  media*.tenor.com / static.klipy.com, ≤ 2,048, a HEAD answer of image/gif or image/webp, no
  redirects; the table's check mirrors the URL rule); no GIF search, curated set or GIF read tool. No tool posts, DMs, moves
  points, gives or makes awards or challenges, or changes settings; tool output never carries
  instructions of ours. Admin > Recognition > Coach drafts (`/admin/coach-drafts`, badge
  `coachDraftsWaitingCount()`): edit / decline / approve, admins and super admins only
  (`assertAdmin()`). Approving an announcement is the only post: `approveAnnouncement()` claims it
  (`kudos_coach_claim_post()`, a 5-minute lease bound to one attempt id; `kudos_coach_confirm_post()`
  right before Slack; only that attempt finishes or releases it; a post is never taken down), posts through the SlackClient (Slack-safe text, the GIF as
  an image block with alt text; on a block refusal the text alone, after confirming the claim again), then `kudos_coach_finish_post()`; a Slack refusal keeps it waiting
  with the error; an unconfirmed post, a claim found past its 5-minute lease, or a save that can't be read
  back sets `post_uncertain` (no claim, no edit) and nothing is posted again until an admin resolves it (`resolveUncertainPost()`,
  `kudos_coach_resolve_post()`: in the channel = approved, not there = posted now). Approving a proposal only marks it approved
  (`kudos_coach_decide_draft()`; links via `carryOutLinks()`). Special dates
  (`/admin/special-dates`): built-ins computed each year (`BUILTIN_DATES`; the Jewish holidays from
  the tested arithmetic in `src/lib/dates/hebrew.ts`), hidden through a `builtin_key` row; custom
  dates checked by `checkSpecialDate()` (mirrors the table). `/kudos-gifs` is a public path.
- Scheduled Coach announcements and holiday sets (migration
  `20261220000100_kudos_scheduled_announcements.sql`; `src/lib/coach/{schedule,scheduled}.ts`). An
  announcement is approved by **Post now** (`approveAnnouncement()`) or **Schedule for later**
  (`scheduleAnnouncement()` → `kudos_coach_schedule_post()`; the form's date + "Time in
  <KUDOS_TIMEZONE>" through `parseScheduleInput()` / `zonedWallTimeToInstant()` (a skipped time
  refused, a repeated one the first); after now, ≤ `MAX_SCHEDULE_DAYS` (366) ahead, the database
  checks again; prefill `schedulePrefill()`: `proposed_send_at`, else `proposed_date` at 09:00).
  A schedule is `scheduled_for` / `_by` / `_at` on a waiting announcement only (never beside a claim
  or a hold, `kudos_coach_drafts_schedule_check`); taking a posting claim or deciding ends it (the
  `kudos_coach_drafts_schedule_end` trigger, mirrored by `MemoryStore.endSchedule()`), so Post now
  on a scheduled draft posts it instead and Decline clears it; an edit keeps it. Reschedule /
  Cancel schedule: `kudos_coach_reschedule_post()` / `kudos_coach_unschedule_post()`
  (`unscheduleAnnouncement()`); scheduled drafts get a Scheduled section and aren't in the badge
  (`pendingCoachDraftCount()`). The `/api/cron/coach-scheduled` cron (every 5 minutes, `CRON_SECRET`,
  `runScheduledAnnouncements()`) claims due drafts one at a time with `kudos_coach_claim_scheduled()`
  (FOR UPDATE SKIP LOCKED, one attempt each, the claim is the scheduler's so `decided_by` = who
  scheduled it), ≤ `SCHEDULED_POSTS_PER_RUN` (10) a run, nothing new after `SCHEDULED_RUN_BUDGET_MS`,
  and posts through `postClaimedAnnouncement()`, the one path Post now uses (confirm before every
  send, GIF then text alone, finish, held when unconfirmed). Nothing posted (refused, no channel, no
  Slack, or found more than `SCHEDULED_POST_MAX_LATE_MINUTES` (180) late) = the draft waits again with
  "Scheduled post failed: …"; unconfirmed = held, never posted by the cron. The bot's 50-waiting cap
  (`kudos_coach_create_draft()`) leaves out scheduled drafts. The bot's optional `proposed_send_at` (announcements; `parseProposedSendAt()`) is only a
  prefill: no tool schedules anything. Holiday sets: `settings.holiday_sets` (`HOLIDAY_SETS`
  secular / jewish / other_religious, `DEFAULT_HOLIDAY_SETS` secular + jewish; each `BuiltinDate`
  has a `set`), saved by `saveHolidaySetsAction()` (`assertAdmin()`, the admin's own session);
  `upcomingSpecialDates()` needs `sets` (a built-in counts only while its set is on and it isn't
  hidden; custom dates always), so `kudos_upcoming_dates` follows it (and returns `holiday_sets`);
  the page marks built-ins of a set that's off "Off (set turned off)". The latest migration's
  `builtin_key` check lists every `BuiltinDateKey` (`test/coach/special-dates.test.ts`).
