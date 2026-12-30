# Kudos: every Slack command in the `/ku` autocomplete + role- and mode-aware help: progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/cmdmenu-brief.md`. Branch `feat/kudos-cmd-menu` off
`origin/feat/kudos-phase1` @ `02467ca` (worktree `/workspace/kudos-app-feat-kudos-cmd-menu-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated
live, and the live Slack app is not edited.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`02467ca` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-cmd-menu"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Manifest: `/kudos`, `/kudos-balance`, `/kudos-prizes`, `/kudos-help` (same `/api/slack/commands` URL, `should_escape: true`, the brief's descriptions; only `/kudos` has a usage hint); ids in `src/lib/slack/ids.ts` (`SLASH_COMMANDS`); `test/slack/manifest.test.ts` reads every entry
- [x] 3. Commands route: `handleSlashCommand()` dispatches on `command` (`/kudos-balance` → balance, `/kudos-prizes` → prizes, `/kudos-help` → help, whatever text follows; `/kudos` unchanged, so `/kudos balance|prizes|help` still work); any other command (or none) gets `UNKNOWN_COMMAND_TEXT` pointing to `/kudos-help` before anything is read, opened or saved; signature check and idempotency untouched; `test/slack/command-menu.test.ts` (handler + signed route)
- [x] 4. Help: `helpText(HelpAudience)` lists give kudos (`/kudos @person message`, `/kudos` alone opens the form, the Give kudos shortcut), then *Points and prizes* (`/kudos-balance`, `/kudos-prizes`) only with points on, then *Kudos admin* (link to `appLink("/admin")`, no new env var) only for owners / admins / super admins, then `/kudos-help`; the `+25` line follows `givingFor()` / `effectiveGiving()` (switch, counted role, giving mode); `helpAudience()` replaces `givesPoints()`; `test/slack/help-audience.test.ts`
- [x] 5. Copy: the recipient's points DM says `/kudos-balance` (`BALANCE_COMMAND`); manifest `long_description` names `/kudos-balance`, `/kudos-prizes`, `/kudos-help`; README commands table + "what `/kudos-help` shows" (the only place that says the old forms still work), every `/kudos balance` mention renamed, six manifest URLs; new `## Update the Slack app (Avi)` (code first, re-paste the manifest in App Manifest with the current staging URL, reinstall if asked, try it); CLAUDE.md convention; `test/docs.test.ts` checks the README section, the manifest text and that no `src` code (outside comments) mentions the old forms
- [x] 6. Local: `npm run lint` ✓, `npm run typecheck` ✓, `npm test` ✓ (1,299 passed; the 18 skipped are the multi-connection Postgres suites, which need `KUDOS_TEST_DATABASE_URL` and run in CI; no SQL changed), `npm run build` ✓; diff scanned for secrets (none) and Matter copy (none)
  - Running code (the real `handleSlashCommand()` on the demo seed: fake people synced from a fake Slack workspace, `MemoryStore`, no network): `/kudos-help` as a member in admin-only mode has *Give kudos* (no `+25`), *Points and prizes* (`/kudos-balance`, `/kudos-prizes`) and the `/kudos-help` line, no admin line; as an admin and a super admin `+25` and the *Kudos admin* link (`<…/admin|Open Kudos admin>`); an owner whose row is a member gets the admin link but no `+25` in admin-only mode; in everyone mode a member gets `+25`; with points off an admin gets no points/prizes lines but keeps the admin link; `/kudos help` / `/kudos balance` / `/kudos prizes` give exactly the new commands' replies; `/kudos` alone opens the form; `/kudos-shop` gets the pointer to `/kudos-help`; 0 kudos saved, 0 Slack posts. The live `/ku` autocomplete can only be seen once Avi updates the Slack app (README)
- [x] 7. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/12; CI `checks` green on `be3399c` (incl. the Postgres suites on `postgres:16`)
- [x] 8. Review stack (3 rounds max, UI/copy work): **passed in round 2**; verdict recorded with `review_pick.py`; table in the PR description. Stopped at ready-to-merge; never merged
  - Round 1 (`be3399c`): Opus 9 · Codex 10 · Gemini Argon 9 · Grok 8. Fixed: Argon F1 / Opus F4 (help finds people with `ensurePeople()`: never-synced guests and other organizations get no `+25`, an owner not linked yet gets the admin link), Grok F1 (no admin line for a role without an email), Grok F2 (manifest: "Kudos also posts…"), Grok F3 (the templates rollout no longer says to set the old usage hint), Opus F1 (unused `SLASH_COMMANDS` removed). Declined: Opus F2 (lower-casing the command name is one harmless line), Opus F3 (the `+25` example predates this branch; out of scope). Checks: lint ✓ typecheck ✓ test ✓ (1,305) build ✓; demo-seed proof re-run (same replies, plus a no-email admin and a never-synced guest); CI `checks` green on `e54d282`
  - Round 2 (`e54d282`): Opus 9 · Codex 10 · Gemini Argon 10 · Grok 9, all APPROVE; every round-1 fix confirmed. Declined: Opus F5 (nit: if Slack's `users.info` fails for someone new, the help fails like `/kudos-balance` and the form already do; logged under Decisions, and changing it would reopen review for a nit)

## Decisions
- **A request with no `command`, or one we don't know, gets the unknown-command reply** (nothing is
  read, opened or saved). Slack always sends the command it was typed as, so this only matters for
  a command added to the Slack app before the code knows it.
- **Text after `/kudos-balance`, `/kudos-prizes` or `/kudos-help` is ignored** (they never send
  kudos or open the form); only `/kudos` reads its text.
- **The route's last-resort error says "Sorry, something went wrong. Please try again."** instead
  of "…sending your kudos…", since the same route now answers balance, prizes and help too (the
  same words the slow path already used).
- **Who gets the Kudos admin line in Slack:** an active, non-guest teammate whose Slack email is on
  the allowlist (owners, found the way `notifyAdminsOfRequest()` already finds admins in Slack), or
  whose counted role is admin or super admin (`givingFor()` → `effectiveGiving().role`, so someone
  who left or became a guest is a member) **and who has an email** (review round 1: without one
  `roleForEmail()` / `is_admin()` give no admin access). It is only a link: the Admin pages still
  check Google sign-in and the role themselves.
- **The help finds the person the way `/kudos-balance` and the form do** (`ensurePeople()`, review
  round 1; before, it read only the directory): someone new is added from Slack, and a guest or
  someone from another organization comes back unsaved, so they never see `+25` or the admin line.
  Someone Slack doesn't know, or who left, gets neither line either. Like `/kudos-balance`, the help
  now makes a Slack call (`users.info`) the first time someone new uses it.
- **A member in admin-only mode gets no extra "only admins can give points" note** in the help: the
  brief asks only that the points line goes away (the giving-off behavior); `/kudos @x +10` already
  says why when they try.
- **Help keeps the `+25` example** (as before, and the existing tests expect it).
- **Update the Slack app after the code is deployed** (README step 1): code from before this branch
  ignores the command name, so `/kudos-balance` there would open the kudos form instead.
