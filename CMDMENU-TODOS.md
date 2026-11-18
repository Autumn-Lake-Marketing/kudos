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
- [ ] 4. Help: role- and mode-aware, from the existing effective-giving logic; Admin link for admins, super admins and owners; tests
- [ ] 5. Copy: new command names in replies, DMs and the manifest `long_description`; README "Update the Slack app" section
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
