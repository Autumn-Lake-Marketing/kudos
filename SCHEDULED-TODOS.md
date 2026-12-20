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
- [ ] 1. Read CLAUDE.md, the Coach code and tests, the cron routes, the verify skill; this file;
  acceptance checklist in a draft PR
- [ ] 2. Migration `20261220000100_kudos_scheduled_announcements.sql`: schedule columns, checks and
  index on `kudos_coach_drafts`; `proposed_send_at`; schedule / reschedule / unschedule / cron
  claim functions (service role only); `settings.holiday_sets`; the wider `builtin_key` check.
  MemoryStore + store interface mirror it; DB tests
- [ ] 3. Admin side: Post now / Schedule for later (date + time in `KUDOS_TIMEZONE`, DST-safe),
  Scheduled section on the list, Reschedule / Post now / Cancel schedule on a scheduled draft,
  failures shown; proposals unchanged
- [ ] 4. Cron `/api/cron/coach-scheduled` (every 5 minutes), the same posting code path as Post now
- [ ] 5. MCP: `kudos_draft_announcement` description, optional `proposed_send_at` (prefill only)
- [ ] 6. Holiday sets: Secular / US, Jewish (+ the missing Jewish holidays), Christian / other
  religious; toggles on Special dates; `upcomingSpecialDates()` / `kudos_upcoming_dates` / the page
- [ ] 7. Tests: Vitest, DB (PGlite), Playwright e2e (`e2e/specs/coach-scheduled.spec.ts`)
- [ ] 8. Docs: CLAUDE.md, README, `supabase/README.md`, verify-kudos skill, this file
- [ ] 9. PR into `feat/kudos-phase1`: checklist marked with proof (CI screenshots / video as test
  teammates), migration named at the top; `checks` + `e2e` green
- [ ] 10. Review stack (Codex, Fable, Grok; Neon skipped for Kudos) ≥ 9, no blockers; stop at
  ready-to-merge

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
(Filled in as they're made.)
