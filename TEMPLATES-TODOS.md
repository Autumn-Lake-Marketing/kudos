# Kudos message templates (values become Slack template buttons): progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/templates-brief.md`. Branch `feat/kudos-message-templates` off
`origin/feat/kudos-phase1` @ `19ec707` (worktree `/workspace/kudos-app-feat-kudos-message-templates-wt`).
The PR goes into `feat/kudos-phase1`, never `main`.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`19ec707` = `origin/feat/kudos-phase1`); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-message-templates"] = false`
- [x] 2. Migration `20261117000100_message_templates.sql`: `template_text` column (≤1000) + backfill (brief texts; others description, else name; only where empty); `MessageTemplate` type (`templateText`), `DEFAULT_TEMPLATES`, both stores (`listTemplates` / `createTemplate` / `updateTemplate` / new `deleteTemplate`), seed · `fb27179` · `test/db/message-templates.test.ts`, `test/supabase-store.test.ts` ("message templates in the stores")
- [x] 3. Shared `applyTemplate()` prefill rule in `src/lib/kudos/templates.ts` (plus `capText()`, `offeredTemplates()`, `MAX_MESSAGE_LENGTH`) · `967cfe0` · `src/lib/kudos/templates.test.ts`
- [ ] 4. Slack modal: template buttons row (≤10 + "More templates…" select), `block_actions` → `views.update`, `readKudosModal`, submit stores optional template id; slash `#words` become plain text; value badges dropped on cards / feed / recap; tests
- [ ] 5. Admin "Message templates" page at `/admin/templates` + `/admin/values` redirect; nav; analytics "Templates used"; CSV `template` column; copy grep; web give form check
- [ ] 6. README / CLAUDE.md updated (prefill rule, migration order); lint, typecheck, test, build green locally
- [ ] 7. Pushed; ONE PR into `feat/kudos-phase1`; CI `checks` green
- [ ] 8. Review stack (3 rounds max); table in the PR; stop at ready-to-merge (never merged)

## Decisions

(Ambiguities resolved with the simplest safe choice; copied into the PR description.)

- **Prefill rule (chosen by the brief; one pure function, `applyTemplate()` in
  `src/lib/kudos/templates.ts`).** Empty box (only spaces counts as empty), or the box still holds
  the template clicked last, unedited: the new template replaces it. Otherwise (they wrote their
  own words) the template goes after their text, separated by a blank line
  (`current.trimEnd() + "\n\n" + template`); their text is never thrown away. Clicking the
  template that's already in the box unchanged changes nothing. The result is capped at
  `MAX_MESSAGE_LENGTH` (1000) without splitting a surrogate pair.
- **"Unedited" ignores the ends and line-break style.** Slack may return the box trimmed or with
  `\r\n`; comparing exactly would turn an untouched template into "their own words" and append.
- **"Already in the box unchanged" also covers a template appended after their words.** Clicking
  it again doesn't add a second copy.

- **No auto-deploy for this branch** (`vercel.json` `git.deploymentEnabled`), like the earlier
  feature branches.
- **TS names follow the new idea, the database keeps its names.** `CompanyValue` → `MessageTemplate`,
  `Kudos.valueId` → `templateId`, `listValues` → `listTemplates` (and create / update, plus a new
  `deleteTemplate`); the table stays `public."values"` and the column `kudos.value_id`.
- **The old `description` stays in the table but is no longer shown or edited.** The template
  form never writes it, so nothing is lost; the backfill used it as starter text for values an
  admin had added.
- **A template with empty text (only possible through raw SQL) isn't offered as a button.** The
  database allows empty text so existing inserts keep working; the app requires 1–1000 characters.

## Needs Avi / staging

- Nothing yet.
