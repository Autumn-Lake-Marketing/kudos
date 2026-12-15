# Kudos: one kudos type (prewritten messages, card, GIFs) and one points field: progress

Branch `feat/kudos-types-gifs` off `origin/feat/kudos-phase1` @ `7a6037b` (worktree
`/workspace/kudos-app-feat-kudos-types-gifs-wt`; the spec was written at `7f5d8f3`, and the base
has since gained the Rewards store, PR #28). ONE PR into `feat/kudos-phase1`, never `main`. One
new migration, a repo file only (never applied anywhere from here); no deploys, no live database
or Slack calls, no HTTP to KLIPY or GIPHY (tests mock `fetch`); `vercel.json`
`git.deploymentEnabled["feat/kudos-types-gifs"] = false`. Spec:
`/workspace/kudos/kudos-types-gifs-spec.md` (section F = the locked decisions). Ticked after every
step with its commit and tests.

## Steps
- [x] 1. Setup: worktree, branch and base checked; this file; `vercel.json` entry; the files in the brief read; Decisions below (`77a14eb`)
- [x] 2. Migration `20261216000100_kudos_types_messages_gifs.sql` (spec D1, plus Decisions 2, 3 and 6): `kudos_types.emoji` / `gif_keywords` / `legacy_value_id`; `kudos_type_messages`, `kudos_type_gifs` (≤ 12 per type, trigger), `kudos_announcement_gifs` (≤ 24), `kudos_gif_settings` (one row); RLS (members read types' messages and GIFs, admins write; the pool and settings admins only; no anon); `kudos` GIF columns (https, lengths, `klipy` / `giphy` / `curated`, all or none); `kudos_set_gif()` (definer, `search_path = ''`, service role, giver, once); `kudos_save_type()` (invoker, one transaction); the five new types (sort −5 … −1, linked to the old templates), the ten cards' emoji where empty, the 35 default messages (types with none). No GIFs seeded. Our own art for the five (`public/kudos-types/puzzle|caring-hands|finish-flag|compass|sprout.svg`). `src/lib/domain/default-types.ts` is the source of truth. Tests: `test/db/kudos-type-messages.test.ts` (15: static file checks incl. only kudos_* objects and the seed matching `DEFAULT_KUDOS_TYPES`; runs twice, seeds once; admin edits kept; old kudos rows identical; legacy links and a missing / deleted template; RLS for member / admin / anon; GIF row and kudos column checks; `kudos_set_gif()`; `kudos_save_type()` atomic), `test/db-pg/kudos-type-messages.test.ts` (3, CI Postgres: twice as owner, 8 racing `kudos_set_gif()` calls set one, a refused save keeps the messages). Updated on purpose: `test/db/tables.ts` (four new tables, no anon), the suites that pin the last migration (positions shifted by one, 41 → 42 files), `test/db/kudos-types.test.ts` (15 types after all migrations); `supabase/README.md` (`dfc9b91`)
- [x] 3. Domain, store and pure logic: `KudosType` gains `emoji`, `gifKeywords`, `messages`, `legacyValueId`; `KudosTypeMessage`, `CuratedGif`, `KudosGif` (`Kudos.gif`), `GifSettings`; store (interface, MemoryStore, SupabaseStore): types read with their messages, `saveKudosType()` saves messages / emoji / GIF words in one call (`kudos_save_type()`), `setKudosGif()`, curated GIFs per type or for the bot posts (`GifOwner`: list, counts, add, update, remove, exact reorder, URL), GIF settings; MemoryStore starts with the fifteen default types. Pure helpers in `src/lib/kudos/types.ts`: `typeOptionLabel()`, `typeMessages()`, `nextMessageIndex()`, `looksLikeBlank()`, `checkTypeMessages()`, `parseKudosTypeForm()` (messages, emoji, GIF words); `builtinKudosTypes()` = the fifteen; `src/lib/gifs/settings.ts` (defaults, labels). Tests: `test/kudos-types-model.test.ts` (15, incl. "no default message contains a blank or a name"); `test/round1/kudos-types.test.ts` forms now carry a message (a type needs one) (`9a34598`)
- [x] 4. GIF layer `src/lib/gifs/`: `types.ts` (`GifCandidate`, `GifProvider`, `GifEnv`), `curated.ts` (active curated GIFs in admin order as allowlisted absolute URLs; `pageOf()` pages of 3 with wrap-around), `provider.ts` (`chosenService()`, `providerEnabled()` = chosen AND keyed, `gifServiceStatus()` + the three Settings lines, `gifProvider()`, `gifCustomerId()` = HMAC of the person id with `KUDOS_GIF_ID_SECRET`, none without it), `klipy.ts` (`/api/v1/{app_key}/gifs/search`, `q`, `per_page` 8, `page`, `customer_id`, `content_filter=high`, `format_filter=gif`; md / sm renditions as given), `giphy.ts` (`rating=g`), `query.ts` (type words + ≤ 4 significant message words; no mentions, links, emails, digits or stop-words; ≤ 100), `select.ts` (service → curated → none; 2 s `AbortSignal.timeout`; never throws; logs only the service and the error's name), `hosts.ts` (`isAllowedGifUrl()`: our Storage's `kudos-type-images/gifs/`, our site's `/kudos-gifs/`, KLIPY / GIPHY media hosts; https, no credentials or port; `isAttachableGifUrl()` for admins). `.env.example`: `KUDOS_GIF_PROVIDER`, `KLIPY_APP_KEY`, `GIPHY_API_KEY`, `KUDOS_GIF_ID_SECRET` (empty). Tests: `test/gifs.test.ts` (18, fetch always mocked: off by default with keys set = no HTTP; chosen without a key = curated; paging and wrap; KLIPY request shape and unaltered URLs; no customer id without the secret; empty / 429 / 500 / bad JSON / network error / timeout / disallowed hosts → curated; GIPHY; query building; allowlist) (`6a17f04`)
- [x] 5. Slack form: the template buttons are gone; block `card_type` is the one **Kudos type** dropdown ("✍️ No type (write my own)" first, then `typeOptionLabel()` of `usableTypes()`, `dispatch_action`, hint "Picks the card and a ready-to-send message. You can edit it."), placed Who → Kudos type → Message; an **Another wording** button (`type_wording` / `another_wording`) for a type with 2+ messages. Metadata `typeId`, `msgIx`, `rev` (old `templateId` still read). `kudosModalAfterType()` + `updateFormForType()` (after the ack, types read fresh with inactive ones for the last message put in, `applyTemplate()` from message 0 or the next wording, new `message_<rev>` only when the text changes, recipients / points kept, `hash`, `hash_conflict` dropped); "No type" keeps the message. Submit reads `typeId` from the select; `value_id` is no longer written (`KudosDraft.templateId`, `NewKudos.templateId`, `TEMPLATE_GONE` removed; stores send `p_value_id: null`); `prepareKudos()` still re-checks the type. Old template clicks are ignored; old forms submit. Help: "pick a kudos type for its card and a ready-to-send message". `/admin/templates` and `/admin/values` redirect to Kudos types (step 9 needed it early). Tests: new `test/slack/type-flow.test.ts` (24: builder, exact `views.update`, unedited box replaced, edited kept + appended, typed first, same type, No type, store not payload, admins-only / forged / inactive ignored, admin can, last type turned off, hash conflict, old template click, giving off, Another wording cycle and edits, one message, submit sets the type with no value_id, forged admins-only refused, old-modal submit); `templates-flow.test.ts` removed (replaced); updated on purpose: `kudos-flow`, `blockkit-builders` (every builder through `guardView`), `value-escaping`, `help-audience`, `routes-flow`, `points-flow`, `super-give-flow` (signature; only `card_type` dispatches for members), `round1/kudos-cards` (wording), `admin-templates` (the page tests became redirect tests)
- [ ] 6. GIF section in the form; GIF in the post and DMs
- [ ] 7. One points field (`external_select`), the options route, money rules, the total line
- [ ] 8. Admin: Kudos types editor (messages, emoji, GIF words, curated GIFs), GIF settings
- [ ] 9. Retire Templates (redirects, nav, dead code), README, CLAUDE.md
- [ ] 10. Web feed GIF, analytics "Kudos types used", CSV `type`, seed and demo
- [ ] 11. Shared `PointsField` (Admin → Points), dollar audit
- [ ] 12. Verify end to end (lint, typecheck, test, build, test:built; Block Kit JSON samples)
- [ ] 12a. Thread GIF hint line in the post and DMs
- [ ] 12b. (Optional stretch) Thread GIF attached from the giver's reply
- [ ] 13. PR into `feat/kudos-phase1`, CI green
- [ ] 14. Review stack (3 rounds max)

## Decisions
1. **The base moved on.** The spec was written at `7f5d8f3`; this branch starts from
   `7a6037b`, which also has the Rewards store (PR #28). `/rewards` UI is still not touched here.
2. **GIF settings live in a new `kudos_gif_settings` row, not `public.settings`.** The Supabase
   project is shared and this migration may only create or change `kudos_*` objects (and the
   named `public.kudos` columns), so the GIF switch, "Match my message", the bot-announcement
   switches and the last announcement GIF used go in one `kudos_*` table (one row, admins read and
   write, service role reads).
3. **Messages are saved with their type in one transaction** through `kudos_save_type()`
   (security invoker: the admin's own row-level security applies, and it checks `is_admin()`
   itself too), so a type never ends up half saved.
4. **The five new types come first** in the dropdown without touching the ten existing rows:
   they're inserted with sort orders −5 … −1. The only change to existing rows is the new
   `emoji` column of the ten built-in cards, filled once where it's still empty (an admin's emoji
   is never overwritten), so every type in the dropdown has its emoji. Nothing else on existing
   rows changes; `public."values"` and `kudos.value_id` are untouched.
5. **Curated GIFs:** an uploaded file in `kudos-type-images/gifs/…`, or an https URL on the GIF
   host allowlist, or a site path under `/kudos-gifs/` (our own placeholder art for the fake
   seed and demo). Removing a curated GIF deletes its row only, never the stored file, so kudos
   already posted with it keep their GIF.
6. **GIFs on bot announcements (addendum):** a separate `kudos_announcement_gifs` pool, managed
   with the same GIF manager as the types' GIFs, plus one switch per message type in
   `kudos_gif_settings` (weekly recap, weekly reminder post, reminder DMs, celebrations,
   challenge announcements, survey announcements; on by default, used only while the pool has
   GIFs). One random GIF per post or per run of DMs, never the last one used when there's
   another; no pool, no GIF. Never an external GIF API.
7. **No web give-kudos form** exists (giving is Slack-only), so none is built here; the shared
   `PointsField` is used first by Admin → Points → Give points. A web give form is a follow-up.

## Needs Avi / staging
- (filled in as the steps land)
