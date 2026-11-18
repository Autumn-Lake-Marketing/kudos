# Kudos: every Slack command in the `/ku` autocomplete + role- and mode-aware help: progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/cmdmenu-brief.md`. Branch `feat/kudos-cmd-menu` off
`origin/feat/kudos-phase1` @ `02467ca` (worktree `/workspace/kudos-app-feat-kudos-cmd-menu-wt`).
The PR goes into `feat/kudos-phase1`, never `main`. Nothing is deployed, merged or migrated
live, and the live Slack app is not edited.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`02467ca` = `origin/feat/kudos-phase1`, clean); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-cmd-menu"] = false` (checked in `test/docs.test.ts`)
- [x] 2. Manifest: `/kudos`, `/kudos-balance`, `/kudos-prizes`, `/kudos-help` (same `/api/slack/commands` URL, `should_escape: true`, the brief's descriptions; only `/kudos` has a usage hint); ids in `src/lib/slack/ids.ts` (`SLASH_COMMANDS`); `test/slack/manifest.test.ts` reads every entry
- [ ] 3. Commands route: dispatch on `command`, back-compat `/kudos balance|prizes|help`, friendly reply for an unknown command; tests
- [ ] 4. Help: role- and mode-aware, from the existing effective-giving logic; Admin link for admins, super admins and owners; tests
- [ ] 5. Copy: new command names in replies, DMs and the manifest `long_description`; README "Update the Slack app" section
- [ ] 6. `npm run lint`, `typecheck`, `test`, `build` green
- [ ] 7. Push; one PR into `feat/kudos-phase1`; GitHub checks green
- [ ] 8. Review stack (3 rounds max, UI/copy work); table in the PR; stop at ready-to-merge (never merge)

## Decisions
