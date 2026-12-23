# Kudos message templates (values become Slack template buttons): progress

TodoWrite isn't available in this session, so progress is tracked here and ticked after every
step. Brief: `/workspace/kudos/templates-brief.md`. Branch `feat/kudos-message-templates` off
`origin/feat/kudos-phase1` @ `19ec707` (worktree `/workspace/kudos-app-feat-kudos-message-templates-wt`).
The PR goes into `feat/kudos-phase1`, never `main`.

## Steps
- [x] 1. Setup: worktree, branch and base confirmed (`19ec707` = `origin/feat/kudos-phase1`); this checklist; `vercel.json` `git.deploymentEnabled["feat/kudos-message-templates"] = false`
- [x] 2. Migration `20261117000100_message_templates.sql`: `template_text` column (≤1000) + backfill (brief texts; others description, else name; only where empty); `MessageTemplate` type (`templateText`), `DEFAULT_TEMPLATES`, both stores (`listTemplates` / `createTemplate` / `updateTemplate` / new `deleteTemplate`), seed · `fb27179` · `test/db/message-templates.test.ts`, `test/supabase-store.test.ts` ("message templates in the stores")
- [x] 3. Shared `applyTemplate()` prefill rule in `src/lib/kudos/templates.ts` (plus `capText()`, `offeredTemplates()`, `MAX_MESSAGE_LENGTH`) · `967cfe0` · `src/lib/kudos/templates.test.ts`
- [x] 4. Slack modal: template buttons row (≤10 + "More templates…" select), `block_actions` → `views.update` (fast ack, hash, `message_<rev>`, recipients / points from state, points re-read), `readKudosModal`, submit stores the optional template id; slash `#words` are plain text; value line dropped on cards / DMs / feed / recap · `bafdc17` · `test/slack/templates-flow.test.ts`, `test/slack/routes-flow.test.ts`, `test/slack/kudos-flow.test.ts`, `test/slack/value-escaping.test.ts`, `src/lib/kudos/parse.test.ts`, `src/lib/recap/recap.test.ts`, `src/lib/slack/client.test.ts`
- [x] 5. Admin "Message templates" page at `/admin/templates` (label, emoji, message, order, on/off, add / edit / delete) + `/admin/values` redirect; nav tab; analytics "Templates used" (hidden when unused); CSV `template` column; copy grep (home hint, manifest hint / description, comments); no web give form (checked) · `84fb81d` · `test/admin-templates.test.ts`, `test/admin-actions.test.ts`, `test/admin-without-slack.test.ts`, `test/active-nav.test.ts`, `src/lib/analytics/analytics.test.ts`, `test/slack/manifest.test.ts`
- [x] 6. README (prefill rule, Slack table, staging steps), `supabase/README.md` (migration order), CLAUDE.md (convention) updated · `5da3660` · `test/docs.test.ts`, `test/db-pg/message-templates.test.ts`. Local: `npm run lint` ✓, `npm run typecheck` ✓, `npm test` ✓ (1,108 incl. the multi-connection suite against a local Postgres 17), `npm run build` ✓; diff scanned for secrets (none) and Matter copy (none)
- [x] 7. Pushed; ONE PR into `feat/kudos-phase1`: https://github.com/AutumnAvi/kudos/pull/9; CI `checks` green on `638f2e3` (run 43954268681, 87 test files incl. the Postgres suite on `postgres:16`)
- [x] 8. Review stack (3 rounds max): **passed in round 2** (Opus 9 · Codex 10 · Gemini Argon 10 · Grok 9, all APPROVE, no open blocker); verdict recorded with `review_pick.py`; table in the PR description. Stopped at ready-to-merge; never merged
  - Round 2 (`168d4fd`): Opus 9 · Codex 10 · Gemini Argon 10 · Grok 9, all APPROVE, no new findings (Codex also checked concurrent same-key retries and points charged once).
  - Round 1 (`638f2e3`): Opus 9 · Codex 8 · Gemini Argon 10 · Grok 8. Fixed: the "already in the box" check matched any suffix (Grok F1 / Codex F1); a template deleted between the checks and the save refused the kudos (Codex F2, blocker); the redraw lost a turned-off last template's text (Opus F2 / Codex F3 / Grok F2); home hint mentioned templates even with none on (Grok F3); the migration-order test pinned "last file" (Opus F1). Declined with reasons under Decisions: Opus F3 (select state), Opus F4 (now fixed by Codex F2).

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

- **The form's first message box keeps the block id `message`.** Only a template click moves it to
  `message_1`, `message_2`, …, so forms opened before the deploy still submit.
- **Template clicks are answered at once and the form is redrawn after the response**
  (`deps.defer()`, Next's `after()`), like the PR #8 fast-ack pattern. A `hash_conflict` is
  dropped; other Slack errors are logged by the deferred-task wrapper.
- **A click that changes nothing (the same template, unedited) sends no `views.update` at all.**
  A click that only moves the highlight keeps the message block id, so nothing typed is lost.
- **A template turned off or deleted after the form opened** does nothing when clicked; on send
  the id is kept if the template still exists (off still counts in analytics) and dropped if it
  was deleted. A missing template never stops a kudos.
- **`+N` points must follow the people** (`@a +25 thanks`). With no value tags, `@a #teamwork +25`
  keeps `#teamwork +25` as message text, like any other words.
- **The weekly recap's "Top values" section is gone** (the brief: no value line in the recap);
  template use is in Admin > Analytics only.

- **No website give-kudos form exists** (checked with a grep of `src/app` and `src/components`:
  giving is Slack-only), so none was built; `applyTemplate()` is ready if one is added later.
- **Reorder stays a sort number** (what the page had); lower first.
- **Delete is tucked behind "Delete…"** (a `<details>` with what happens to old kudos) instead of
  a JavaScript confirm. Kudos sent from a deleted template stay and count as "Written from scratch".
- **"Templates used" keeps active templates with 0 kudos** (so unused ones show) and a turned-off
  one only if it was used; the card is hidden when no kudos in the range used any template.
- **Message limit counts like Slack's box** (UTF-16 units, so the whole template always fits the
  1000-character input); the label limit counts characters as people do (an emoji is one).
- **Template text keeps its line breaks** (the browser's `\r\n` becomes `\n`); only the ends are trimmed.
- **The repo's `slack/manifest.yml` copy was updated** (usage hint without `[#value]`, description
  without "values"). Nothing else in the manifest changed: template buttons use the existing
  interactivity URL and need no new scope.

- **A template deleted between the checks and the save** (a foreign-key refusal on
  `kudos_value_id_fkey`) makes `saveKudos()` save again without the link, with the same request
  key (the failed attempt wrote nothing). `create_kudos_once()` is unchanged.
- **"Already in the box unchanged" means the whole box, or the template added after a blank
  line** (review round 1): their own sentence that merely ends with a short template's words
  still gets the template added.
- **The "More templates…" select keeps `action_id: "template_more"`** (as the brief says). Slack
  may keep showing an earlier pick after a button click, and picking the same option twice sends
  nothing (it was already applied). Cosmetic; worth a look on staging.
- **The home page hint doesn't mention templates** (it can't know whether any are on without an
  extra read); `/kudos help` does, only when some are offered.

- **CI flake fixed in the Postgres test harness (after the review passed; test-only).** CI on
  `168d4fd` passed all 1,112 tests but reported 2 unhandled `57P01` errors: `pool.end()` resolves
  before its clients hang up, and the forced `drop database` cut them. `test/db-pg/harness.ts`
  `close()` now waits for every client to end first. Reproduced with a slowed `client.end()`
  (old teardown: unhandled `57P01`; new: none). No app code or test check changed.

## Needs Avi / staging

- **Apply the migration on staging:** `supabase/migrations/20261117000100_message_templates.sql`
  (additive; safe to run twice). Never applied live from here.
- **Optional, cosmetic:** in the Slack app config, update the `/kudos` usage hint to
  `@person [+points] your message | balance | prizes | help` and the short description, to match
  `slack/manifest.yml`. No new scopes or URLs.
