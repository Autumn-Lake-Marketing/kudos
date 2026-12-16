# Kudos Coach connector (MRP-19): progress

Branch `feat/kudos-coach-connector` off `origin/feat/kudos-phase1` @ `a6e6b52` (worktree
`/workspace/kudos-app-feat-kudos-coach-connector-wt`; rewards store, kudos types + GIFs, admin layout and
the rewards_manager role are already on the base). ONE PR into `feat/kudos-phase1`, never `main`. One
new additive migration, a repo file only (never applied anywhere from here); no deploys, no live
database or Slack writes; `vercel.json` `git.deploymentEnabled["feat/kudos-coach-connector"] = false`.
Ticked after every step with its commit and tests.

## Why (Avi, Dec 15)
- A team motivation bot ("Kudos Coach"), steered by Avi and his boss, notices quiet teams, upcoming
  holidays and special dates, and suggests posts, incentives, giveaways or spot awards.
- It connects through an MCP server on the Kudos site and may only DRAFT: nothing posts to Slack and
  no points move unless an admin approves on the site.

## Steps
- [x] 1. Read the files in the brief; this file (plan, decisions)
- [x] 2. Migration `20261218000100_kudos_coach_connector.sql`: `kudos_bot_tokens` (hash only, guard
  trigger), `kudos_bot_calls`, `kudos_bot_rate_events`, `kudos_special_dates`, `kudos_coach_drafts`
  (guard trigger, posted check); RLS on all (admins read, never `token_hash`; nothing for members,
  rewards managers or anon); service-role functions `kudos_bot_auth()`, `kudos_bot_take()`,
  `kudos_bot_log_call()`, `kudos_coach_create_draft()`, `_edit_draft()`, `_decide_draft()`,
  `_claim_post()`, `_finish_post()`, `_release_post()`. Tests: `test/db/coach-connector.test.ts`
- [x] 3. Admin > Settings > Kudos Coach (`/admin/settings/coach`, Settings → More settings): make a
  token (shown once, `BotTokenForm`), list, revoke, latest 100 calls
- [x] 4. `/api/mcp` (`src/lib/coach/mcp.ts`): Streamable HTTP, JSON answers, stateless; Origin →
  bearer token (hash + constant-time) → rate limit (60/min, 1,000/day; 429) → body (64 KB) →
  initialize / ping / tools/list / tools/call; every request logged; GET / DELETE 405
- [x] 5. Read tools (`src/lib/coach/read-tools.ts`): recent activity, quiet people, quiet teams,
  point budget, upcoming dates (points only). The curated GIFs tool was dropped (scope change, below)
- [x] 6. Draft tools: `kudos_draft_announcement`, `kudos_draft_proposal` (idempotency key, 50
  waiting per bot); the only write is `kudos_coach_create_draft()`
- [x] 7. Coach drafts (`/admin/coach-drafts`, `/admin/coach-drafts/[id]`): edit, decline, approve
  (announcement posted once; proposal only marked approved + carry-out links); Recognition →
  Coach drafts with the waiting badge
- [x] 8. Special dates (`/admin/special-dates`): 15 built-ins (US holidays + Rosh Hashanah, Yom
  Kippur, Hanukkah, Passover from `src/lib/dates/hebrew.ts`), hide / show, custom dates (add,
  edit, delete; yearly Feb 29 on Feb 28)
- [x] 9. `/kudos-gifs` in `PUBLIC_PREFIXES` (+ `/api/mcp`, also skipped by the proxy matcher);
  `test/slack-signin/proxy.test.ts`
- [x] 10. README "Kudos Coach connector" (Connect a bot, Coach drafts, Special dates, staging
  steps), `supabase/README.md`, CLAUDE.md; no new env vars
- [x] 11. Tests: `test/db/coach-connector.test.ts`, `test/coach/{mcp,admin,special-dates,docs}.test.ts`;
  migration-order and nav suites shifted by one (no checks removed); the rewards manager walk now
  covers the three new action files
- [ ] 12. lint, typecheck, test, build, test:built (all pass locally); vercel.json; PR; CI green
- [ ] 13. Review stack (council, security change, up to 5 rounds)

## Decisions
1. **Routes:** tokens at `/admin/settings/coach` (lit as Settings), the queue at `/admin/coach-drafts`
   (+ `/[id]` for Edit / Approve / Decline), the calendar at `/admin/special-dates`. All
   `requireAdminPage()` / `assertAdmin()` (admins and super admins; rewards managers refused).
2. **No MCP SDK:** four methods and JSON answers only, so the transport is ~250 lines on Web
   Request / Response; no new dependency.
3. **Protocol:** versions `2025-11-25` (latest published), `2025-06-18`, `2025-03-26`, `2024-11-05`;
   the client's when we speak it, else the latest. Stateless (no `Mcp-Session-Id`), no SSE stream
   (GET / DELETE 405), JSON-RPC batches refused (removed from MCP in 2025-06-18). An unsupported
   `MCP-Protocol-Version` header is a 400.
4. **Tokens:** `kudos_coach_` + 32 random bytes (base64url). Looked up by SHA-256 (unique index), then
   compared again with `timingSafeEqual`. The first 6 random characters are kept for display. At
   most 20 active tokens. Any admin (not only super admins) can make one, as the brief says.
5. **Every MCP request counts and is logged** (initialize, notifications, tools/list too). The log
   keeps the tool, outcome, an argument summary (numbers, ids, enum-like words; text only as its
   length), duration. Unauthorized / rate-limited rows are capped at 20 a minute per token (and for
   no token) so nobody can fill the log; the call log isn't pruned (bounded by the rate limit); rate
   counters are pruned per token after 2 days.
6. **Origin:** a request with an `Origin` header must come from the site's own origin
   (`NEXT_PUBLIC_SITE_URL`); server-side bots send none.
7. **tools/list** shows every tool to every token; the scope is checked on the call (tool error,
   logged "denied").
8. **Ids:** tools accept any id-shaped value (`^[A-Za-z0-9][A-Za-z0-9-]{0,63}$`; uuids in the
   database, `mem-…` in demo mode) and then check it exists.
9. **Points only:** nothing the tools compute is in dollars; people's own words (a kudos message) are
   passed through as written. Points off: the budget tool returns `{points_enabled: false}` and
   activity leaves out points.
10. **Quiet people / teams:** "last kudos" looks back 365 days; lists are cut at 200 with
    `truncated`.
11. **Upcoming dates:** birthdays as month, day and a label only; anyone with that post turned off is
    left out entirely; the window is at most 366 days.
12. **Announcement post:** title in bold, body, then "For @person and *Group*"; all text through
    `slackSafe()` (no @here / @channel pings). Refused by Slack (an API error): nothing posted, the
    draft keeps waiting with the error. Not confirmed (timeout, HTTP / server error): it keeps
    waiting and says to check the channel before approving again. Approval not saved after a post:
    the post is deleted and the claim given back.
13. **Proposals:** approving only marks them approved; the page links to Give a spot award / Spot
    awards (spot award), New challenge (incentive, giveaway) and Admin > Points (super admins only).
14. **Edit:** title, text, audience (counted teammates and groups) and, for proposals, points.
15. **Special dates:** built-ins are never stored, only a `builtin_key` row saying hidden; a custom
    date can't be hidden (delete it). The admin page lists every date at its next occurrence (not only
    a year ahead: Hanukkah can be 374 days away).
16. **Hebrew calendar:** our own arithmetic (Dershowitz & Reingold) instead of a library;
    `test/coach/special-dates.test.ts` checks it against the runtime's ICU Hebrew calendar for
    2000–2080 and against known dates.
17. **Tab titles:** the draft page's tab is "Coach draft" (bot-written titles never in the tab).
18. **Commits** use the repo's existing author identity per command (no git config change).
19. **Scope change (Avi, Dec 16): no GIF work in this build.** Removed the `kudos_curated_gifs` read
    tool and the optional GIF on announcement drafts (the tool argument, the `gif_*` draft columns in
    the not-yet-applied migration, the edit picker, the preview and the GIF on the approved post:
    announcements post as text through the SlackClient). No GIF data was added or seeded. The
    `/kudos-gifs` public-path fix (step 9) was already done, so it stays. Round 1 of the review
    stack was cancelled before any result and recorded as such; the next round reviews the new diff.
