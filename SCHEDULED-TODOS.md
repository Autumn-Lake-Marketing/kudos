# Scheduled Coach announcements + holiday sets: progress

Branch `feat/kudos-scheduled-announcements` off `origin/feat/kudos-phase1` @ `8f8f87a` (worktree
`/workspace/kudos-app-feat-kudos-scheduled-announcements-wt`; the Coach connector PR #31, testing PR #32
and admin-emails PR #33 are already on the base). ONE PR into `feat/kudos-phase1`, never `main`. One
new additive migration, a repo file only (never applied anywhere from here). **Not merged by me** (the
brief's merge rule: it adds a migration): stop at ready-to-merge. No deploys, no live database or
Slack writes; `vercel.json` `git.deploymentEnabled["feat/kudos-scheduled-announcements"] = false`.
Ticked after every step with its commit and tests.

## Why (Avi, Dec 20)
- Kudos Coach (connected to staging) reported that approving an announcement posts it right away:
  there's no way to schedule it for a date and time.
- Coach also said the team mainly marks Jewish and secular holidays, not Christmas or other
  religious ones; today every built-in shows unless an admin hides it one by one.

## Steps
- [x] 1. Read CLAUDE.md, the Coach code and tests, the cron routes, the verify skill; this file;
  acceptance checklist in draft PR #34 (`1f01556`)
- [x] 2. Migration `20261220000100_kudos_scheduled_announcements.sql`: schedule columns, checks and
  index on `kudos_coach_drafts`; `proposed_send_at`; the `kudos_coach_drafts_schedule_end` trigger;
  `kudos_coach_schedule_post()` / `_reschedule_post()` / `_unschedule_post()` /
  `_claim_scheduled()` (service role only); `kudos_coach_create_draft()` (same signature) stores
  `proposed_send_at`; `settings.holiday_sets`; the wider `builtin_key` check. MemoryStore + store
  interface mirror it. Tests: `test/db/scheduled-announcements.test.ts` (PGlite),
  `test/db-pg/coach-scheduled.test.ts` (real concurrency, CI's Postgres)
- [x] 3. Admin side: Post now / Schedule for later (date + "Time in Asia/Hebron", DST-safe),
  Scheduled section on the list, Reschedule / Post now / Cancel schedule on a scheduled draft,
  failures shown on the list and page; proposals unchanged
- [x] 4. Cron `/api/cron/coach-scheduled` (every 5 minutes): `runScheduledAnnouncements()` →
  `postClaimedAnnouncement()`, the code Post now uses
- [x] 5. MCP: `kudos_draft_announcement` description, optional `proposed_send_at` (prefill only);
  `kudos_upcoming_dates` description and `holiday_sets` in its answer
- [x] 6. Holiday sets: Secular / US, Jewish (+ 10 Jewish holidays), Christian / other religious;
  toggles on Special dates; `upcomingSpecialDates()` / `kudos_upcoming_dates` / the page
- [x] 7. Tests: `test/coach/{schedule,scheduled,holiday-sets}.test.ts`, additions to
  `test/coach/{mcp,docs,admin,special-dates}.test.ts`, DB tests, `e2e/specs/coach-scheduled.spec.ts`
- [x] 8. Docs: CLAUDE.md, README (schedule table, tools, Coach drafts, Special dates, staging
  steps), `supabase/README.md`, verify-kudos skill, this file
- [x] 9. PR #34 into `feat/kudos-phase1`: checklist marked with proof (CI screenshots and videos as
  `e2e-admin@example.com`, `docs/screenshots/scheduled-announcements/`), migration named at the
  top; `checks` + `e2e` green on every code head (`cce791f`, `d52f589`)
- [x] 10. Review stack (Codex, Fable, Grok; Neon skipped for Kudos) ≥ 9, no blockers: **passed**;
  stopped at ready-to-merge (not merged: the brief's merge rule for migrations)
  - Round 1 (54a5d7e): Fable 9, Codex 9, Grok 9, all approve; Gemini Neon skipped (forced, Kudos).
    Passed. Fable's five nits fixed anyway (a focused round 2 checks them, since two change
    behaviour): F1 the bot's 50-waiting cap leaves out scheduled drafts; F2 a failed Post now on a
    scheduled draft says its schedule was cancelled; F3 a scheduled post found more than 3 hours late
    isn't posted (decision 21); F4 the list shows a draft held by an interrupted run as Held; F5
    two comments.
  - Round 2 (focused on `d52f589`): Fable 9, Codex 9, Grok 9, all approve, F1–F5 confirmed.
    Declined: Fable F6 (the "schedule was cancelled" note only in the clicking admin's message:
    other admins see the draft back in Waiting with the Slack error, so the schedule is visibly
    gone) and F7 (one `isHeld()` helper for the two held checks: both use `POST_CLAIM_MINUTES` the
    same way; a refactor with no behaviour change).
  - Note: the very first push (`1f01556`, this file only) was built by Vercel as a Preview of the
    base code, because `vercel.json` didn't list the branch yet (added in `1f295a5`). No build
    since; nothing reached production.

## Acceptance checklist
| # | Flow | Expected |
| --- | --- | --- |
| 1 | Approve & post now | A waiting announcement approved with "Post now" posts once in the kudos channel, exactly as today (GIF included, text alone if Slack refuses the GIF) |
| 2 | Approve & schedule | "Schedule for later" with a future date and time saves the schedule, posts nothing, shows "Scheduled for <date, time> (<app time zone>)"; prefilled from `proposed_send_at` or `proposed_date`; past times and times over a year ahead are refused with a clear message |
| 3 | Coach drafts list | Scheduled announcements are in a Scheduled section with their time (and who scheduled them) |
| 4 | Reschedule / Post now / Cancel schedule | Reschedule changes the time; Post now posts immediately, once; Cancel schedule returns it to Waiting as a pending draft |
| 5 | Cron | `/api/cron/coach-scheduled` posts a due scheduled draft once; two runs (or a run and a Post now) never post twice; `result_ts` saved, draft approved; no `CRON_SECRET` = 401 |
| 6 | Failures | A failed scheduled post is recorded (`last_error`) and shown; an unconfirmed post is held until an admin checks the channel, never posted again automatically |
| 7 | Proposals | Approving a proposal still only records the OK; no schedule option |
| 8 | Holiday sets | Defaults Jewish + Secular ON, other religious OFF; toggles save and persist after reload; non-admins can't change them |
| 9 | `kudos_upcoming_dates` + Special dates page | Only built-ins from enabled sets (and not hidden ones) plus every custom date; the page matches and explains sets that are off |
| 10 | New Jewish holidays | Correct dates for 2026–2028 (tested) |
| 11 | MCP | `kudos_draft_announcement` still only saves a draft; its description says admins can post now or schedule |
| 12 | Hygiene | `npm run check:personal-emails` passes; no real emails, secrets or Matter copy |
| 13 | Existing tests | Unit, DB and e2e still pass; none weakened or deleted |

## Decisions
1. **Holiday sets live on the settings row** (`settings.holiday_sets text[]`, default
   `{secular,jewish}`, a check for the three values) rather than a new table: it's one company value
   read with the other settings, the existing `settings_select_admins` / `settings_update_admins`
   policies already give exactly admins and super admins read and write, and it's saved with the
   admin's own session like the other recognition settings (celebrations, the reminder).
2. **Grouping** (as the brief): Secular / US = New Year's Day, Valentine's Day, Memorial Day,
   Independence Day, Labor Day, Halloween, Thanksgiving, New Year's Eve; Jewish = Rosh Hashanah, Yom
   Kippur, Hanukkah, Passover + the ten added; Christian / other religious = Christmas Eve,
   Christmas Day, St. Patrick's Day.
3. **The ten added Jewish holidays**, counted back from the next Rosh Hashanah with the existing
   arithmetic: Tu BiShvat (15 Shevat), Purim (14 Adar / Adar II), Yom HaShoah (27 Nisan; Friday →
   Thursday, Sunday → Monday), Yom HaZikaron (the day before Yom HaAtzmaut), Yom HaAtzmaut (5 Iyar;
   Friday / Saturday → the Thursday before, Monday → Tuesday; the Knesset rules since 2004), Lag
   BaOmer (18 Iyar), Shavuot (6 Sivan), Tisha B'Av (9 Av; Saturday → Sunday), Sukkot (15 Tishrei)
   and Shemini Atzeret / Simchat Torah (22 Tishrei, one entry; the note says Simchat Torah is the
   next day outside Israel). Each notes it starts at sundown the evening before; Israel's three
   national days are in the Jewish set. Checked against published 2021–2028 dates and ICU for
   2000–2080.
4. **A scheduled announcement stays `pending`** with `scheduled_for` / `scheduled_by` /
   `scheduled_at` set: the connector's rule that an approved announcement has its Slack message is
   kept, so "approved" still means "posted". Scheduling is the admin's approval for later.
5. **A posting claim (or a decision) ends the schedule** (the `kudos_coach_drafts_schedule_end`
   trigger, and the table check refuses a schedule beside a claim or a hold). So Post now on a
   scheduled draft posts it now, Decline clears it, the cron's claim consumes it, and a held draft
   can never carry a schedule (so the cron never posts it). The existing claim / confirm / finish /
   release / resolve functions are unchanged.
6. **A scheduled post that posts nothing** (Slack refused, no kudos channel, Slack not connected,
   the text too long, a failure before Slack) goes back to Waiting as a plain draft with
   "Scheduled post failed: …" as its last error: shown on the list (under Waiting) and the page,
   counted in the badge, for an admin to Post now, schedule again or Decline. It is never retried by
   itself, so a post can't go out hours or days late without an admin's say. Slack not confirming
   holds the draft exactly like Post now ("Scheduled post not confirmed: …").
7. **`decided_by` of a cron post is the admin who scheduled it** (the cron's claim is made in their
   name), so "Approved … by" reads like Post now.
8. **The sidebar badge counts waiting drafts only**: scheduled ones were approved and need nothing;
   a failed one is back in Waiting and counted again.
9. **Scheduling needs the kudos channel and Slack**, like Post now: a schedule that can only fail
   isn't saved.
10. **Prefill:** the bot's `proposed_send_at`, else `proposed_date` at **09:00**, in
    `KUDOS_TIMEZONE`, only while still to come; otherwise no date and 09:00. The date field's
    min / max are today and a year ahead.
11. **Time zone:** the date and time are read in `KUDOS_TIMEZONE` with `zonedWallTimeToInstant()`:
    a wall time the clocks skip is refused ("doesn't exist … the clocks go forward then"); one
    they pass twice is the first of the two. "Within a year" = at most 366 days ahead (the same
    window as `proposed_date` and the special dates list).
12. **The cron runs every 5 minutes** (`*/5 * * * *`). The repo's only evidence about the Vercel
    plan is that the hourly request reminders already need a plan with crons more often than daily
    (`ADMIN-LAYOUT-TODOS.md`, README); nothing says 5 minutes isn't allowed, so the brief's schedule
    stands, noted in the README's staging steps.
13. **Per run:** at most 10 posts, claimed **one at a time**, and nothing new claimed after 40 s
    (the route's `maxDuration` is 60): a run never claims a draft it then doesn't get to post. A
    run that dies mid-post leaves a claim that runs out and is held (never posted again by itself).
14. **`proposed_send_at` was added** (announcements only; ISO 8601 with an offset or
    `YYYY-MM-DDTHH:MM` in `KUDOS_TIMEZONE`; now to a year ahead; when `proposed_date` is given too
    it must be the same local day). It's stored and only prefills the scheduler: no tool schedules,
    posts or changes settings. `kudos_coach_create_draft()` is replaced with the same signature
    (the database allows a little slack either side of the window; the server checks exactly).
15. **Scheduling clears an old `last_error`** (it's a new approval); rescheduling keeps the row as it
    is otherwise. Cancel schedule records nothing about who cancelled (as before, only edits and
    decisions are attributed); it takes no actor.
16. **Edit stays available on a scheduled draft** and keeps the schedule; the post uses the draft as
    it is when it's posted (read again under the claim, as Post now does).
17. **Built-ins of a set that's off keep their Hide / Show button** on the page, so per-date choices
    are ready for when the set is turned on; a hidden built-in of an off set shows both pills.
18. **`upcomingSpecialDates()` now requires `sets`** (no silent "all sets" default a caller could
    forget). The existing upcoming-list tests pass every set explicitly, with the same expectations.
19. **Existing tests changed only where the brief changes behavior** (none deleted or weakened):
    the cron list (+1 row) and the Coach docs check ("no Coach cron" → exactly
    `coach-scheduled` every 5 minutes, still no MCP cron); the migration-order suites shifted by one;
    the 2026 / 2027 built-in tables extended with the new keys; the `builtin_key` check test reads
    the latest migration (and checks the connector's 15 are still there); the MCP
    `kudos_upcoming_dates` test turns every set on first (the default now leaves Christmas out) and
    also checks `holiday_sets`; the draft page test checks Post now / Schedule for later instead of
    "Approve and post", and the held page now also has neither.
20. **e2e drafts are inserted inside each test** (the reset takes them out) instead of the global
    seed, so the other specs and the screenshot baselines don't change. The app gets a per-run
    random `CRON_SECRET` (`E2E_CRON_SECRET`, made in `playwright.config.ts` and masked in CI).
21. **A scheduled post the cron finds more than 3 hours late isn't posted** (review round 1, F3): it
    waits again with "Scheduled post failed: it was more than 3 hours late …". That only happens
    when the cron didn't run (an outage, a missing secret); posting a holiday greeting a day late by
    itself is what decision 6 avoids. 3 hours leaves room for a skipped run or two.
22. **The bot's 50-waiting cap leaves out scheduled drafts** (review round 1, F1): they were
    approved for later and don't wait for an admin.
