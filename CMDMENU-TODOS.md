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
- [ ] 6. `npm run lint`, `typecheck`, `test`, `build` green
- [ ] 7. Push; one PR into `feat/kudos-phase1`; GitHub checks green
- [ ] 8. Review stack (3 rounds max, UI/copy work); table in the PR; stop at ready-to-merge (never merge)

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
  who left or became a guest is a member). It is only a link: the Admin pages still check Google
  sign-in and the role themselves.
- **The help reads only the directory** (as `/kudos help` did; no Slack API call): someone not in it
  yet gets the company default for the points line and no admin line until their first kudos or
  the next sync adds them. A guest, someone from another organization or someone who left gets no
  points line and no admin line.
- **A member in admin-only mode gets no extra "only admins can give points" note** in the help: the
  brief asks only that the points line goes away (the giving-off behavior); `/kudos @x +10` already
  says why when they try.
- **Help keeps the `+25` example** (as before, and the existing tests expect it).
- **Update the Slack app after the code is deployed** (README step 1): code from before this branch
  ignores the command name, so `/kudos-balance` there would open the kudos form instead.
