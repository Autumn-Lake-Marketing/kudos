# Kudos message templates (values become Slack template buttons): progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/templates-brief.md`. Branch `feat/kudos-message-templates` off
`origin/feat/kudos-phase1` @ `19ec707` (worktree `/workspace/kudos-app-feat-kudos-message-templates-wt`).
The PR goes into `feat/kudos-phase1`, never `main`.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`19ec707` = `origin/feat/kudos-phase1`); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-message-templates"] = false`
- [ ] 2. Migration: `template_text` column + backfill (brief texts); types, stores, defaults updated; PGlite test
- [ ] 3. Shared `applyTemplate` prefill rule + tests
- [ ] 4. Slack modal: template buttons row (≤10 + "More templates…" select), `block_actions` → `views.update`, `readKudosModal`, submit stores optional template id; slash `#words` become plain text; value badges dropped on cards / feed / recap; tests
- [ ] 5. Admin "Message templates" page at `/admin/templates` + `/admin/values` redirect; nav; analytics "Templates used"; CSV `template` column; copy grep; web give form check
- [ ] 6. README / CLAUDE.md updated (prefill rule, migration order); lint, typecheck, test, build green locally
- [ ] 7. Pushed; ONE PR into `feat/kudos-phase1`; CI `checks` green
- [ ] 8. Review stack (3 rounds max); table in the PR; stop at ready-to-merge (never merged)

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches.

## Needs Avi / staging

- Nothing yet.
