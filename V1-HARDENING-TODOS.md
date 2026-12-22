# Kudos V1 launch hardening: progress

Branch `feat/kudos-v1-hardening` off `origin/feat/kudos-phase1` @ `34d79c0` (worktree
`/workspace/kudos-app-feat-kudos-v1-hardening-wt`; scheduled announcements PR #34 is on the base).
ONE PR into `feat/kudos-phase1`, never `main`. One new migration, a repo file only (never applied
anywhere from here). **Not merged by me** (the brief's merge rule: it adds a migration): stop at
ready-to-merge. No deploys, no live database, Slack or email writes; `vercel.json`
`git.deploymentEnabled["feat/kudos-v1-hardening"] = false` from the first push.

## Why (Avi, Dec 21, for the New Year's launch)
1. /rewards/premium-gifts crashed in a demo ("canceling statement due to statement timeout"), and the
   site feels slow.
2. Nobody has walked every page as regular staff.
3. Non-kosher restaurant gift cards (Panera Bread and the rest of `food_and_drink`) must go and stay gone.
4. Rewards managers / approvers want email per request and a weekly digest, each person's choice.
5. A daily price and shipping check that only ever asks an admin.

Out of scope (held for after launch): GIFs on regular kudos, an address validator, an Amazon Business
link, more store brands, editing the preset messages, who may give points, super-admin typed amounts.

## Steps
- [x] 0. Read CLAUDE.md, the files the brief names, test/db, e2e, the verify skill; this file; the
  acceptance checklist in draft PR #35 (the first push also turned Vercel builds off)
- [x] 1. Timeout and slowness: RLS role checks once per statement (70 SELECT policies); store pages
  read in parallel; link prefetch off in lists and the sidebar; `points_config` once on Home; the
  "Try again" page; `test/db/launch-hardening.test.ts`, `test/store-speed.test.ts`
- [x] 2. Regular staff pass: `e2e/specs/staff.spec.ts` (a real member session, a staging-size
  catalogue), and `e2e/specs/launch-admin.spec.ts` for the admin side; what they found is below
- [x] 3. Food gift cards archived, `settings.blocked_gift_card_groups`, the sync, the admin's block
  list; `test/blocked-groups.test.ts`
- [x] 4. Approver email: the per-request email's links; `/api/cron/requests-digest`; the digest switch;
  `test/requests-digest.test.ts`
- [x] 5. `/api/cron/price-check`; the Gift shelf's manual checks and shipping changes;
  `test/price-check.test.ts`, `test/price-shelf.test.ts`
- [x] 6. Docs: CLAUDE.md, README, supabase/README, verify-kudos skill, .env.example (a comment)
- [x] 7. PR: checklist marked with proof (`docs/screenshots/v1-hardening`), migration named at the top,
  timings
- [x] 8. Review stack (Codex, Fable, Grok; Neon skipped for Kudos) ≥ 9, no blockers; stop

## What was slow (measured)
| | Before | After |
| --- | --- | --- |
| The shop's list as a member, 200+ rewards / 300 photos (PGlite, `launch-hardening.test.ts`) | 1,115 ms, 139,499 buffers | 15 ms, 2,093 buffers |
| Supabase calls for one look at Gift cards, scrolled to the end (production build, a counting stand-in for Supabase) | 1,009 (346 to Auth), from 179 link prefetches | 10 (3 to Auth), no prefetches |
| Premium gifts, the same | 156 | 10 |
| Home's Supabase calls | 20 | 19 (`points_config` was read twice) |
| Waits in a row on a store page (30 ms each in the stand-in) | 6 | 5 (prizes, balance, settings and role together) |

The staging diagnosis (7.8 s and 127,084 buffers for staff, 8 s timeout) is the same shape as the
first row: the role checks ran for every row, and for every child row of a reward. The second row
is the rest of "the site is slow", and it's also why the page tipped over: every reward card's link was
prefetched, and each prefetch ran the proxy's sign-in check, the page's sign-in check and a read of
that prize, against the same small database the list was waiting on.

## Decisions
1. **The policy fix, nothing else, for the timeout.** The brief's fallbacks (one access function, a
   service-role read path) weren't needed. The helper functions (`is_admin()` …) are unchanged.
2. **Every Kudos SELECT policy, not only the staff pages' ones.** The same mechanical change with the
   same conditions, so one test can say "no bare role check in any read policy" and price checks,
   which now grow by 30 rows a day, don't slow the admin pages next. Insert / update / delete policies
   are untouched (they run for the row being written). Functions that take a column
   (`kudos_challenge_visible(id)`, `kudos_survey_invited(…)`) have to run per row and stay.
3. **The proxy still asks Supabase Auth on each page visit** (`auth.getUser()`), and the page asks
   again: the proxy can't hand its answer to the page without a header a visitor could forge, and the
   page's own check is the real one. One extra call per page is left, on purpose.
4. **`prefetch={false}` on lists and the sidebar**, not a new link component everywhere: every page is
   rendered on demand with no loading shell, so a prefetch never made a click faster.
5. **The retry page is Next's error page for `/rewards`, `/prizes` and `/redemptions`** (still a 500, so
   monitoring sees it). It covers any failed read, sign-in lookups included, with one small component.
6. **Blocking a group archives its cards; unblocking restores none.** The brief asks for archive, and
   an admin should choose what comes back. A card in a blocked group that isn't archived (added by
   hand) is hidden by the next sync, and can't be published or restored meanwhile.
7. **Any admin may change the block** (the brief says "admin"); the sync button stays super admins.
8. **Not blocked, for Avi to decide:** the brief's list of the other groups has no clear restaurant in
   it. Two to look at by hand: **Dave & Buster's**, if Tremendous files it under entertainment (arcade
   and restaurant), and **Instacart** / the grocery cards, kept as asked. An admin can archive any
   single card in Admin → Prizes and it stays gone.
9. **The digest leaves out the reader's own requests** (someone else has to handle them), and covers
   "handled in the past 7 days" as approved-and-moving, delivered or declined; cancelled ones aren't
   anyone's work. No Slack digest: the brief asks for email.
10. **Mondays 06:00 UTC** (08:00 / 09:00 in Asia/Hebron). A partly failed run isn't repeated (nobody
    gets two); if nobody could be emailed the week is given back and the run answers 502.
11. **No dollars in either email** beyond the gift card's own amount ("$25"), like the Requests list.
12. **The price bot goes through `kudos_record_price_check()`** as the brief asks, wrapped by
    `kudos_record_bot_check()`. Two things a daily check needs were added to it, for the bot only:
    the same price doesn't replace the review that's waiting, and a price an admin dismissed isn't
    raised again the next morning. The regular cost, which an admin's small check updates, is left
    alone by the bot, so prices never drift without someone saying yes.
13. **Sold out and back in stock work as with an admin's check** (hidden, shown again): the existing
    rule. An admin's "discontinued" isn't undone by the bot; that gift needs a manual check instead.
14. **Shipping** is its own flag on the shelf, not a price review: a review needs new points, and points
    don't include shipping. What was seen is also in each check's note.
15. **"Needs a manual check" waits 7 days after someone records a price**, because Amazon (most of the
    shelf) will likely block the check every day.
16. **One honest request per gift per day**: its own User-Agent, no retries, no workarounds for stores
    that refuse.
17. **Existing tests changed only where behaviour did**: the migration-order pins shift by one, the
    cron list gains two rows, the notification defaults gain `requestDigest`, the sync / prize-form
    suites that use food cards start with nothing blocked, and one `next/link` stand-in drops
    `prefetch` like the real one. None deleted or weakened.
18. **No TodoWrite tool in this session**, so the numbered steps are the list above.
19. **Most gifts will need a manual check.** A trial of the real fetch and reader over the 30 starter
    links from the build box (Dec 22; one visit each, nothing recorded): 4 read (JBL ×2, Dyson ×2);
    Amazon (20) and Nintendo show no price a program can read; Bose and lululemon answer 403; Ember and
    Therabody show a robot check; Apple lists every iPad size. Vercel may fare a little differently. To
    cover more, link gifts to the maker's own store, or use an official price feed (Amazon's needs an
    account: out of scope here). Two of the four would open a review on the first run (JBL is on sale at
    $99.95 and $69.95 with no list price on the page, Dyson's V10 at $349.99): Dismiss keeps the points.

## Review stack
- Round 1 (`3a80bc0`): Fable 8, Codex 7.5, Grok 6, all "changes"; Neon skipped (forced, Kudos). All three
  found the rewritten policies, the lock order and the digest sound. Fixed, each with a test:
  1. (all three) What a page's JSON-LD refuses (several prices, another currency) stays refused: the meta
     tags are read only when there's no JSON-LD offer, and a price has to say it's in US dollars.
  2. (Codex, Grok) An admin's "discontinued" could be undone in two days (sold out, then in stock): kept
     in the database under the lock, in MemoryStore, and a page can't set it.
  3. (all three) The address check and the connection each looked the name up: the check is now the
     connection's own lookup (`publicLookup()`). 6to4 and Teredo addresses are refused.
  4. (Fable) The tag scans were quadratic: a broken page could hang the run, and be first in line the
     next day. Linear now, and a page that breaks the reader is recorded as "needs a manual check".
  5. (Codex, Fable) A group blocked while a sync runs: new cards go in with their group and the block
     check in one step (`kudos_add_catalog_gift_card()`); a race test on real Postgres.
  6. (Fable) Blocking locks cards in the order a reorder does (no deadlock); an unused grant dropped.
  7. (Grok) `planCatalogSync()` must be told the blocked groups (no default).
  Trying the new HTTPS client on real pages also showed that announcing "Connection: close" made some
  stores drop the page half way: fixed, and tested over a real local connection.
- Round 2 (`fd12abd`): Codex 8.5, Fable 8, Grok 8, all "changes", every round 1 fix confirmed but two gaps
  in them. Fixed, each with a test:
  1. (all three) An offer without one clear price ("from $10", an unreadable amount, stock only) still let
     the meta tags fill it in: once a page has a JSON-LD offer, they're never read.
  2. (Fable) A status like 999 crashed the run from inside the new client; two more patterns were slow on
     megabytes of spaces or slashes (a price over 40 characters or an address over 2,048 isn't read).
  Declined: (Fable F11) a guard for `savePrize(id, …, { catalogGroup })` on an existing prize: the one
  caller, the sync, only ever adds.
- Round 3 (`ce7e6ab`): Grok 9, Fable 8.5, Codex 8.5; nothing open in the policies, the blocking or the
  emails. Fixed in the price page reader, each with a test:
  1. (Fable) A small page whose parts all point at each other ("@id") multiplied the work: everything a
     page can make the reader follow now counts against one limit (`MAX_STEPS`, then "The page lists too
     many offers to read."), an object's reference and an address are worked out once, and every value it
     reads has a length limit.
  2. (all three) A page address over 2,048 characters after a redirect broke the reading: such a page is
     read without comparing addresses.
  3. (Fable) A status like 999 now says "The store blocked the check (HTTP 999)."
  Also found while in there: an offer's own currency (in its price specification) goes before the one of
  the list it's in; a very long "@graph" was dropped without a word.
  Declined: (Grok F6) reading "sold out" from a page in another currency with no price: a foreign
  storefront's stock isn't ours, so it stays with an admin.
- Round 4 (`86b1c37`): Fable 9, Grok 9, Codex 8.5; the round 3 fixes confirmed but one gap. Fixed, with
  tests:
  1. (Codex, Fable) The offer count was still read without a length limit, once per reference: it's now
     compared with 1 and nothing else. The hostile-page sweep covers every field the reader looks at,
     each long value shared by 60,000 references: 1,141 pages, the slowest 1.1 s, nothing threw.
  2. (Fable) An address with a "#part" was cut again for every offer; a test for the very long "@graph".
- Round 5 (`a6bae28`): Fable 9, Codex 9, Grok 9, all "approve". **Passed.** Since then only a test, a
  duplicate picture and this file changed. Taken: (Fable F20) a test that a "from" price with one offer
  is the price; (Fable F21) `staff-gift-cards.png` was the same picture as `staff-gift-cards-no-food.png`.
  Declined: (Fable F19) a limit on different addresses per page: only a made-up page with 175,000 of them
  takes 4.4 s, it's linear, and gifts a run doesn't get to go first the next day.

## What the staff pass found
Every member page (30 page tests), both request flows, the refusals and the Slack paths, as
`e2e-member@example.com` on about 200 rewards. No member page answered an error, threw or logged a
console error once the policies were fixed. What it, and looking at its pictures and videos, turned up
(all fixed, each with a test):
1. **Link prefetches** (the cause of most of the site's database traffic): reward cards, categories and
   the sidebar, then the logo and the breadcrumb, which the browser test caught after the first fix.
   `staff.spec.ts` "opening and scrolling the gift cards…" (now zero) and `test/store-speed.test.ts`.
2. **The crash page on a failed read** → "We couldn't load rewards" with Try again. `staff.spec.ts`
   breaks the read on purpose and recovers.
3. **Admin → Prizes**: a refused Restore squeezed the card's name to a sliver, and after blocking a group
   the picker sat on the next group, one click from blocking it. `launch-admin.spec.ts`.
4. **A blocked card's product could still be put on a card that's in the shop** (`setPrizeProductAction`),
   found reading the diff. `test/blocked-groups.test.ts`.
5. The digest switch's text wrapped; shortened, with the explanation in the card's intro.

The staff reward list through the real PostgREST in CI: **49 ms** for 206 rewards (two runs).
