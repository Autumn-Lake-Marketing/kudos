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
  point budget, upcoming dates (points only). No GIF read tool (scope changes 19–20, below)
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
- [x] 12. lint, typecheck, test, build, test:built (all pass locally); vercel.json; PR #31 into
  `feat/kudos-phase1`; CI green on every pushed head
- [x] 13. Review stack (council, security change, up to 5 rounds): stopped at the round cap
  (round 5: Fable 9 and Grok 9 approve, Codex 7 with one blocker, fixed after round 5), then a
  focused round 6 on that fix asked for by the Kudos PM: **passed** (Codex 10, Fable 9.5, Grok 9)
  - Round 1: cancelled before any result (scope change 19: the diff changed under review).
  - Round 2: Opus 8 (approve), Codex 6, Grok 7; Gemini Neon skipped (forced, kudos). Fixed: an
    announcement Slack didn't confirm is **held** (`post_uncertain`): nothing is posted again, even
    after the lease, until an admin says whether it's in the channel (`kudos_coach_resolve_post()`;
    Codex F1, blocker); a save whose answer was lost is checked before any clean-up, and a post that
    can't be taken down holds the draft instead of claiming it was (Codex F2, Opus F1, Grok F5); old
    kudos count under the type that replaced their template (`typeOfKudos()`, Codex F3); text that
    grows past Slack's 3,000 once escaped is refused at draft, edit and approve, never cut (Codex F4,
    Opus F4); the queue lists every waiting draft (paged reads; Codex F5, Grok F3, Opus F6); a
    retried key answers with the draft's status now (Grok F1); the call log keeps `kind` and lengths
    only and names only known MCP methods (Grok F2, Opus F2); with `group_id` the budget tool keeps
    the company's totals and puts the group's on `group` (Grok F4); the call log keeps 90 days (Opus
    F5). Declined: a `test/db-pg` suite (Opus F3): the PGlite suite runs every new function (claim,
    finish, release, resolve, the key, the 50 cap, the rate limit, the log cap); the locks are plain
    row locks and advisory locks like the existing QR / reminder ones.
  - Round 3: Grok 8, Opus 7, Codex 6; Gemini Neon skipped (forced). Fixed: a posting claim left past
    its lease (the server stopped mid-post, Slack hung, or the hold couldn't be saved) is held, never
    claimed again; an edit after the lease holds it too; the page offers the check-the-channel
    answers for it (Opus F1, Codex R2-F1, Grok R2-F1); a save whose outcome can't be read back keeps
    the post and holds the draft, never deletes it (Opus F2, Codex R2-F2, Grok R2-F2); releasing is
    tried twice; a held draft can't be edited, and its edit form is hidden (Opus F3, Grok F2); a
    retried key answers with the draft before any GIF request or check (Grok F1, Opus F4); the call
    log names only the tool's own arguments and only its enum values (Codex R2-Grok-F2); the Slack
    length limit applies to announcements only (Codex F6); a type annotation (Opus F5). Declined: a
    timeout on chat.postMessage (Opus F1, optional): it would change the shared Slack client for every
    feature; the lease-to-hold rule covers a hang.
  - Round 4: Fable 9 (approve; the picker now names Fable for the Claude seat), Grok 8, Codex 6;
    Gemini Neon skipped (forced). Fixed: each claim belongs to one posting attempt (an attempt id):
    it's confirmed (and its lease renewed) right before Slack is called, and only that attempt may
    finish or release it, so an attempt that stalls past its lease never posts and an older attempt
    never acts on a newer claim (Codex F1, Grok F1, Fable F3); a post is never taken down any more:
    a save that can't be confirmed is tried once more, then the draft is held; a draft an admin
    already marked "in the channel" keeps its post (Codex F2, Grok F1, Fable F1); everything Slack
    needs is read before Slack is called, and a failure there gives the claim back (Fable F2); the
    draft page's actions are capped at 60 s, well inside the lease (Fable F3); a dead clear in the
    edit (Fable F4).
  - Round 5 (the cap): Fable 9 (approve), Grok 9 (approve), Codex 7; Gemini Neon skipped (forced).
    Codex's one blocker (R4-Codex-F1, partly open): when Slack refused the GIF's blocks, the text-only
    fallback sent again without checking the attempt's claim, so a GIF send that stalled past the
    lease and was then refused could post a second copy (Fable and Grok: unreachable under the 60 s
    action cap). Fixed after round 5: Coach no longer uses the shared `postWithGif()`; the claim is
    confirmed again before the fallback send (`approve.ts`; regression test in
    `test/coach/admin.test.ts`), commit `9d55adc`. Left as they are: Fable's two wording nits (a
    late first save reported as held; a failed confirm worded as "took too long"; both leave the
    right state).
  - Round 6 (focused, after the cap; Kudos PM's request): scoped to `git diff 9d55adc~1..9d55adc`.
    Codex 10, Fable 9.5, Grok 9, all approve, no blockers; Gemini Neon skipped (forced). All three
    confirm the round-5 blocker is closed (every send in `approveAnnouncement()` follows a
    `confirm()` for its attempt), no new duplicate or lost post, the shared `postWithGif()` is
    unchanged for other features, and the regression test fails without the fix. One doc nit
    (this entry) fixed.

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
20. **Scope update (Avi, Dec 16): an announcement draft may carry a GIF link** (`gif_url`, overrides
    part of 19). Https only; host media*.giphy.com, i.giphy.com, media*.tenor.com or static.klipy.com
    (`media*` = `media` plus optional digits, e.g. media0–4.giphy.com, media1.tenor.com); at most
    2,048 characters; the host must answer a HEAD request (3 s, no redirects followed) as image/gif or
    image/webp (`checkGifUrl()`; tests mock fetch). Stored on the draft row (the table's check repeats
    the URL rule; a proposal never has one). Shown as a preview in the queue and on the draft; the
    edit form keeps it, removes it, or replaces it with a checked link. On approval it goes into the
    Slack post as an image block with alt text (the draft's title, else "GIF") through the existing
    `postWithGif()`: if Slack refuses the picture (nothing posted), the text goes alone. Still no GIF
    search, curated set or GIF read tool.
21. **Held posts** (rounds 2–4): a post Slack didn't confirm sets `post_uncertain`; so does a
    posting claim found past its 5-minute lease (by a claim or an edit), since the server may have
    stopped after Slack took the post, and a post whose approval can't be saved. A held draft is
    never claimed or edited; an admin resolves it as "in the channel" (approved, no saved message;
    the posted check allows that) or "not there" (posted now, once). Decline stays open. Each claim is
    one attempt's (`posting_attempt`), confirmed right before Slack; a post is never deleted by Kudos.
