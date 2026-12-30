# Database

- `migrations/` — schema, row level security policies and the five starting message templates
  (they were company values; the table is still `public."values"`). Applied in filename order.
  - Phase 1: `20261109…` (people, values, kudos, celebrations, settings, admin allowlist).
  - Phase 2 (points and prizes), **repo files only, not applied anywhere yet**:
    `20261110000100_points_and_prizes_schema.sql` (append-only `points_ledger`, `prizes`,
    `prize_denominations`, `prize_variants`, `prize_images`, `redemptions`, `redemption_codes`,
    points settings columns, RLS), `20261110000200_points_functions.sql` (service-role-only
    transactional functions for give-with-points, request, approve / decline / ordered /
    shipped / delivered, and adjustments) and `20261110000300_prize_images_storage.sql` (the
    private `kudos-prize-images` bucket; only admins upload, members read images of published
    prizes).
  - Tremendous gift cards, **repo file only, not applied anywhere yet**:
    `20261111000100_tremendous_fulfillment.sql` (a Tremendous product id per gift-card amount;
    the latest vendor attempt on a redemption; a service-role-only `record_redemption_provider()`
    and a trigger that refuses a decline or a hand-placed order while a vendor order is open).
    Additive only: no new tables or policies.
  - Giving controls, **repo file only, not applied anywhere yet**:
    `20261111000200_giving_controls.sql` (giving defaults in `settings`: on/off, reset period,
    a company-wide reset time and the gift-card approval mode; the existing `monthly_allowance`
    is the default amount. A `people_giving_settings` table for per-person overrides, where
    admins manage every row and members read only their own. `points_period_start()`, and
    `create_kudos_with_points()` using each person's own amount, period and on/off switch).
    Safe to run twice; keeps every row; defaults are the Phase 2 behavior.
  - Admin polish, **repo files only, not applied anywhere yet**:
    `20261112000100_checkout_once.sql` (a one-time `request_key` on redemptions, unique per
    person; `request_redemption()` gets it as an optional sixth argument, gives back the first
    redemption for a repeated key and refuses the same prize and option from the same person
    within 60 seconds; the new service-role `request_redemption_once()` also says whether it
    created the redemption) and `20261112000200_bulk_points.sql` (service-role
    `adjust_points_bulk()`: one `adjust` ledger row per person, all or nothing). Additive;
    safe to run twice.
  - Round 3 polish, **repo file only, not applied anywhere yet**:
    `20261115000100_round3_mark_redeemed.sql` (service-role `redeem_redemption()`: "Mark
    redeemed" for a custom prize or donation, the existing `transition_redemption()` steps
    approved → ordered (the one spend) → delivered in one transaction; a repeat changes nothing
    and returns `redeemed: false`; gift cards and apparel are refused). One new function, no
    table changes; safe to run twice. The gift card catalog needs no migration (it reuses
    `prize_denominations.tremendous_product_id`).
  - Review fixes (F1–F29), **repo files only, not applied anywhere yet**, in this order. Each is
    additive, keeps every row and is safe to run twice; existing function signatures are kept
    (new behaviour goes into new functions), so the running app keeps working until the new code
    ships:
    1. `20261116000100_slack_idempotency.sql`: `kudos.slack_request_key` (unique) and the
       service-role `create_kudos_once()` (one Slack request, one kudos, one set of points);
       `slack_event_receipts` + `claim_slack_event()` (a retried event runs once);
       `create_kudos()` / `create_kudos_with_points()` require active, non-bot people and lock
       the giver `for no key update` (no reciprocal-gift deadlock).
    2. `20261116000200_bounded_reads.sql`: `received_kudos()`, `person_kudos_counts()` and
       `points_balances()` (security invoker, RLS applies).
    3. `20261116000300_points_safety.sql`: `for no key update` in `request_redemption()`,
       `request_redemption_once()`, `adjust_points()` and `adjust_points_bulk()`;
       `points_requests` + `adjust_points_once()` / `adjust_points_bulk_once()` (one admin form,
       one set of entries); `redemptions.tremendous_product_id` / `value_cents` snapshot (with a
       backfill of open gift-card requests).
    4. `20261116000400_save_prize.sql`: `save_prize()` (prize, amounts, variants and new photos
       in one transaction).
    5. `20261116000500_people_sync.sql`: `people.slack_team_id` / `is_guest`, `is_member()`
       excluding guests, and `upsert_person_from_slack()` (locked; links an email only to a
       placeholder row with no history).
    6. `20261116000600_vendor_orders.sql`: the vendor guard also keeps a vendor's order reference
       from being replaced; `claim_redemption_provider()` (compare-and-set before calling the
       vendor).
    7. `20261116000700_auth_guards.sql`: `auth_email()` only for Google sign-ins;
       `points_config()` only for members, admins and the service role.
    8. `20261116000800_gift_code_encryption.sql`: `redemption_codes.code` up to 2,000 characters
       (encrypted codes, `KUDOS_GIFT_CODE_KEY`).
  - Message templates, **repo file only, not applied anywhere yet**, after the review fixes:
    `20261117000100_message_templates.sql` (`values.template_text`, up to 1,000 characters: what
    a template button puts in the Slack message box. Backfills the five starting templates' text
    and, for any other row, its description or else its name, only where the text is still
    empty). `kudos.value_id` stays and now means the template clicked last (optional, analytics
    only). Additive; keeps every row; safe to run twice; RLS unchanged (members read, admins
    write).
  - Super admins, **repo file only, not applied anywhere yet**, after the message templates
    (live name `kudos_super_admins`): `20261117000200_kudos_super_admins.sql`
    (`people_giving_settings.is_super_admin`, default false, flags nobody; `is_admin()` is also
    true for an active, non-guest, non-bot teammate with the flag whose email is the signed-in
    Google user's; `create_kudos_with_points()`, and so `create_kudos_once()`, skips the giving
    switch and allowance window for them, every other check kept). The flag is written through
    the table's existing admins-only policies. Additive; keeps every row; safe to run twice.
  - Roles and giving mode, **repo file only, not applied anywhere yet**, after the super admins
    (live name `kudos_roles_and_giving_mode`): `20261117000300_kudos_roles_and_giving_mode.sql`
    (`people_giving_settings.role`: `member` / `admin` / `super_admin`, default `member`; rows
    with `is_super_admin` become `super_admin`, then that column is dropped. `settings.giving_mode`:
    `everyone` (default) / `admins_only`. `is_admin()` is true for owners (`admin_allowlist`) and
    for an active, non-guest, non-bot teammate with role admin or super_admin whose email is the
    signed-in Google user's; the new `is_super_admin_user()` is the same for owners and role
    super_admin. `people_giving_settings` writes need `is_super_admin_user()`; a
    `settings_giving_guard` trigger refuses changes to the mode, the company giving default,
    allowance, period and "reset allowances now" from anyone else signed in (the service role
    passes). `create_kudos_with_points()`, and so `create_kudos_once()`, refuses a member's points
    in `admins_only`; admins keep their allowance; super admins stay unlimited. `points_config()`
    also returns `giving_mode`.) Keeps every row; safe to run twice.
  - Slack approvals, any-amount gift cards, approval modes, cancel and the low balance alert,
    **repo files only, not applied anywhere yet**, after the roles and giving mode, in this order:
    1. `20261119000100_kudos_slack_approvals.sql`: `redemption_admin_messages` (the Slack
       messages admins got about each request; RLS on, nobody but the service role),
       `redemptions.decided_by` / `decided_by_person_id`, and `kudos_act_on_redemption()` (approve
       or decline a request still `requested`, under a row lock; otherwise it returns the row
       unchanged with who acted).
    2. `20261119000200_kudos_cancel_redemption.sql`: status `cancelled` (+ `cancelled_at`);
       `kudos_cancel_redemption()` (the signed-in requester, `my_person_id()`) and
       `kudos_cancel_redemption_for()` (service role, for Slack): row lock, release and restock
       once, only while requested.
    3. `20261119000300_kudos_custom_amounts.sql`: `prizes.amount_mode` (`fixed` / `any`),
       `amount_min_cents` / `amount_max_cents`, `tremendous_product_id`, `questions`;
       `redemptions.currency` / `answers`; `save_prize()` saves them; `kudos_request_redemption()`
       (the checkout: the one-time key, the amount checked and priced as ceil(amount ÷
       `dollars_per_point`), answers checked, stock, hold); `points_config()` also returns
       `dollars_per_point`.
    4. `20261119000400_kudos_approval_modes.sql`: `settings.redemption_approval_mode` (`manual` /
       `auto_notify` / `auto_silent`; first run copies `gift_card_approval = 'auto'` as
       `auto_notify`; the old column stays, unused); `settings_giving_guard` also refuses it from
       anyone but super admins and owners.
    5. `20261119000500_kudos_low_balance.sql`: `settings.low_balance_threshold` /
       `low_balance_alerted_at` (super admins and owners only, through the same trigger) and
       `kudos_low_balance_check()` (service role; one alert per drop below the threshold).
  - Prize order (Admin → Prizes drag and drop), **repo file only, not applied anywhere yet**,
    after the files above: `20261122000100_kudos_prize_order.sql`. Backfills
    `prizes.sort_order` to 0..n-1 in today's order (sort order, name, id; archived last);
    `save_prize()` (same signature and grants) puts a new prize with no order at the end and
    keeps an edited one's place; `kudos_reorder_prizes(uuid[])` (security invoker, so the
    admins-only RLS on `prizes` applies, plus an explicit `is_admin()` check; granted to
    `authenticated` and `service_role`) takes exactly the unarchived prize ids, each once, locks
    every prize row `for no key update`, numbers them in that order and the archived ones after,
    or changes nothing. Keeps every row; safe to run twice.
  - Super give (super admins type any amount in Slack), **repo file only, not applied anywhere
    yet**, after the prize order file: `20261123000100_kudos_super_give.sql`. Replaces only
    `create_kudos_with_points()` (same signature, security invoker, service role only, as
    before): a counted super admin (active, non-guest, non-bot, role read under the giver's
    `for no key update` lock) may give any whole number from 1 to 100,000 per person; admins
    and members still only the preset `point_options`. Changes no rows; safe to run twice.
    Every new function is `security definer` with `search_path = ''`, revoked from `public` and
    `anon`, and granted only where it's called from.
  - Round 1, **repo files only, not applied anywhere yet**, in this order after super give:
    1. `20261125000100_kudos_premium_gifts.sql`: prize type `premium_gift` (category
       `premium_gifts`), `prizes.sale_point_cost` / `sale_ends_at` / `stock_hidden` (members can't
       read a stock-hidden prize); admin-only `prize_sourcing`, `prize_price_checks`
       (append-only), `prize_price_reviews`, `gift_orders` (no anon grant); `redemptions.tracking_number`
       / `tracking_carrier`; `settings.premium_markup` / `price_review_threshold_pct` (super
       admins only, in `settings_giving_guard`); `kudos_points_for_cost()`,
       `kudos_record_price_check()`, `kudos_decide_price_review()`, `kudos_record_gift_order()`,
       `kudos_ship_gift()`; `kudos_request_redemption()` (same signature) prices premium gifts.
    2. `20261125000200_kudos_premium_shelf_seed.sql`: the 30 starter gifts as drafts (generated by
       `npm run seed:premium`; skips any `seed_key` already there).
    3. `20261125000300_kudos_direct_gifts.sql`: admin-only `direct_gifts`, `gift_orders.direct_gift_id`
       and the direct gift functions (no ledger entries).
    4. `20261125000400_kudos_types.sql`: `kudos_types` (10 built-in cards), `kudos.type_id`,
       `kudos.card_token`, `kudos_set_type()`, and the public Storage bucket `kudos-type-images`.
  - The gift card catalog sync, **repo file only, not applied anywhere yet**, after round 1:
    `20261126000100_kudos_gift_card_catalog.sql`: `prizes.gift_card_group` (nullable, gift cards
    only, `^[a-z0-9_]{1,60}$`), the Rewards subcategory, written only by the sync (service role);
    `kudos_sync_gift_card()` (service role only, `security invoker`, `search_path = ''`): the sync's
    update of a card it has, under the prize's row lock, never on an archived card.
  - Surveys, **repo file only, not applied anywhere yet**, after the gift card catalog:
    `20261130000100_kudos_surveys.sql`: `kudos_surveys`, `kudos_survey_questions`,
    `kudos_survey_audience`, `kudos_survey_rounds`, `kudos_survey_invites`,
    `kudos_survey_completions`, `kudos_survey_responses`, `kudos_survey_answers` (RLS, no anon
    grants, no direct reads of anonymous responses); `settings.surveys_enabled`,
    `survey_min_responses` (3 or more), `surveys_channel_id`, `last_surveys_date`; the ledger's
    `reward` kind with `source` / `source_id` (and `points_available()` / `points_balances()`,
    same signatures, counting it); `kudos_surveys_config()`, `kudos_save_survey()`,
    `kudos_set_survey_status()`, `kudos_close_survey_round()`, `kudos_submit_survey_response()`
    (service role only) and `kudos_survey_results()`.
  - Spot awards and challenges, **repo file only, not applied anywhere yet**:
    `20261130000200_kudos_awards_challenges.sql`: `kudos_groups`, `kudos_group_members`,
    `kudos_awards`, `kudos_award_givers`, `kudos_award_grants` (append-only; only the Slack card is
    added once), `kudos_challenges`, `kudos_challenge_groups`, `kudos_challenge_claims` (decided
    once, never deleted), `kudos_challenge_admin_messages` (service role only); RLS on all of them,
    no anon grants; the private `kudos-challenge-evidence` bucket (5 MB, png / jpeg / webp / pdf;
    the claimant and admins read); `settings.last_challenges_date`; two unique indexes on the
    ledger (one reward per grant, one per claim); `kudos_save_group()`, `kudos_delete_group()`,
    `kudos_save_award()`, `kudos_set_award_state()` (super admins and owners),
    `kudos_award_period_start()`, `kudos_give_award()`, `kudos_save_challenge()`,
    `kudos_set_challenge_status()`, `kudos_end_due_challenges()`,
    `kudos_submit_challenge_claim()`, `kudos_review_challenge_claim()` and
    `kudos_withdraw_challenge_claim()` (giving, claiming and reviewing: service role only).
  - QR code recognition, **repo file only, not applied anywhere yet**:
    `20261130000300_kudos_qr_recognition.sql`: `kudos_qr_codes` (+ `kudos_qr_code_groups`,
    `kudos_qr_code_people`; external codes always moderated), `kudos_external_recognitions` (+
    `kudos_external_recipients`; what was sent never changes, decided once), `kudos_qr_rate_events`
    and `kudos_qr_admin_messages` (service role only); RLS on all of them, no anon grants (admins
    read codes and the queue; members read approved visitor notes only through
    `kudos_visitor_recognitions()`, without the email); `settings.brand_name`, `brand_logo_path`,
    `brand_primary` / `brand_accent` (`#rrggbb`), `last_qr_date`; `qr` added to `kudos.source`
    (its check replaced by name); the private `kudos-branding` bucket (1 MB; png / jpeg / webp;
    admins write and read); `kudos_save_qr_code()`, `kudos_rotate_qr_code()`,
    `kudos_set_qr_code_active()` (admins), `kudos_qr_take()`, `kudos_qr_prune_rate_events()`,
    `kudos_qr_submit()`, `kudos_qr_moderate()`, `kudos_qr_set_post()` (service role only).
  - Celebrations, the weekly reminder, analytics segments and the export log, **repo file only, not
    applied anywhere yet**: `20261201000300_kudos_celebrations_export.sql`: birth years cleared and
    then refused (`kudos_celebrations_birthday_no_year_check`); `kudos_celebration_prefs` (no row =
    both posts on; members read their own, admins all), `kudos_celebration_rewards` (one per person,
    kind and calendar year; append-only), `kudos_celebration_days` (each posted day and who it owed
    points, frozen then; append-only; service role writes), `kudos_reminder_dms` (the weekly
    reminder's DMs: a 5-minute lease through `kudos_claim_reminder_dm()`, then sent once; service
    role writes), `kudos_analytics_segments` (admins) and
    `kudos_export_log` (append-only; admins read; never row data), RLS on all of them and no anon
    grants; eleven `settings` columns (`celebration_dm_enabled`, `celebration_upcoming_days`,
    `birthday_points` / `anniversary_points` (super admins and owners only, the
    `kudos_settings_celebration_points_guard` trigger), `kudos_reminder_enabled`,
    `kudos_reminder_weekday` (default 4 = Thursday), `kudos_reminder_channel_id`,
    `kudos_reminder_dm_enabled`, `kudos_reminder_include_upcoming`,
    `last_kudos_reminder_week_start`, `last_kudos_reminder_dm_week_start`); `celebration` added to the ledger's reward sources (its
    check replaced by name); `kudos_set_my_birthday()`, `kudos_clear_my_birthday()`,
    `kudos_my_celebrations()`, `kudos_set_my_celebration_prefs()` (the signed-in teammate's own),
    `kudos_set_celebration_prefs_for()`, `kudos_grant_celebration_reward()` and
    `kudos_log_export()` (service role only), `kudos_save_segment()` / `kudos_delete_segment()`
    (admins).
  - Security pass, **repo file only, not applied anywhere yet**, after celebrations and export:
    `20261209000100_kudos_security_pass.sql`: `search_path = public, pg_temp` on the 28
    `SECURITY DEFINER` functions the Supabase advisor lists for `authenticated`;
    `kudos_cancel_redemption()` service role only (the web cancels through
    `kudos_cancel_redemption_for()`); the other 27's grants re-stated (signed-in users and the
    service role, never `public` or `anon`; each refuses the wrong caller itself); an index on each
    of 13 Kudos foreign keys that had none (`<table>_<column>_idx`). No rows, tables or function
    bodies change; safe to run twice. Re-running an older file by hand can undo it (they re-grant
    and reset the search path), so run this one again after any older one. Decisions and callers:
    `SECURITY-PASS-TODOS.md`.
  - Sign in with Slack, **repo file only, not applied anywhere yet**, after the security pass:
    `20261213000100_kudos_slack_signin.sql`: `auth_email()` (and so `is_admin()`, `is_member()`,
    `is_super_admin_user()`, `my_person_id()` and every policy built on them) answers only for a
    Slack sign-in by a counted teammate: a `slack_oidc` identity whose Slack-verified email is the
    account's confirmed email, and an active, non-guest, non-bot `people` row saved with that
    sign-in's workspace (`slack_team_id`), by Slack user id, else by email for a row no Slack user
    is linked to; it returns that row's
    email. Owners need the row too. Google and every other sign-in get null. Same signature,
    definer rights, search path and grants; no rows; safe to run twice. Goes out together with the
    code that signs in with Slack, after one Slack user sync. Decisions: `SLACK-SIGNIN-TODOS.md`.
  - The Rewards store, **repo file only, not applied anywhere yet**, after Slack sign-in:
    `20261215000100_kudos_rewards_featured.sql`: `prizes.is_featured boolean not null default false`
    (add column if not exists), the admins' Featured switch (Admin → Prizes → Feature, through the
    admin's own session and the existing `prizes_update_admins` policy). No policy, grant, function
    or trigger changes; `save_prize()` and the gift card sync never set it; every reward starts
    unfeatured. Safe to run twice, before or after the code. Decisions: `REWARDS-STORE-TODOS.md`.
  - **Kudos types and GIFs** (apply after the Rewards store file, then deploy the code):
    `20261216000100_kudos_types_messages_gifs.sql`: `kudos_types.emoji`, `gif_keywords` and
    `legacy_value_id` (the old message template a type replaces, for analytics);
    `kudos_type_messages` (1–5 prewritten messages per type) and `kudos_type_gifs` (each type's
    curated GIFs, at most 12: a file under `gifs/` in the existing `kudos-type-images` bucket or an
    allowlisted https URL), members read and admins write; `kudos_announcement_gifs` (the bot
    posts' GIFs) and `kudos_gif_settings` (one row: the GIF switches), admins only; the chosen GIF
    on `kudos` (`gif_provider`, `gif_id`, `gif_url`, `gif_preview_url`, `gif_alt`, https only, all
    or none) set by `kudos_set_gif()` (service role, the giver only, once); `kudos_save_type()` (a
    type and its messages in one transaction, the admin's own row level security). Seeds the five
    new types (Teamwork, Compassion, Going the Extra Mile, Integrity, Growth), the ten built-in
    cards' emoji (only where empty) and every type's default messages (only for a type with none);
    no GIFs. `public."values"` and `kudos.value_id` are untouched. Safe to run twice. Decisions:
    `TYPESGIFS-TODOS.md`.
  - **The admin layout build** (apply after the kudos types file, then deploy the code), **repo
    file only, not applied anywhere yet**: `20261217000100_kudos_rewards_manager.sql`. The role
    check on `people_giving_settings.role` also allows `rewards_manager`; `is_rewards_manager()` and
    `can_fulfil_rewards()` (= `is_admin()` or `is_rewards_manager()`; definer, `search_path ''`,
    never public or anon); new select-only policies (the existing ones unchanged) let rewards
    managers read every row of `redemptions`, `prize_sourcing`, `gift_orders`, `direct_gifts`,
    `prizes`, `prize_denominations`, `prize_variants` and `prize_images` (never `settings`, giving
    settings, the ledger or gift card codes; writes stay with the service-role functions);
    `kudos_notification_prefs` (per person: request notifications by Slack / email, no row = both
    on; your own row read and update, admins read all) and `kudos_request_reminders` (one row per
    request and stage: a 10-minute lease through `kudos_claim_request_reminder()`, then `sent_at`;
    service role only). No rows change. Safe to run twice. Decisions:
    `ADMIN-LAYOUT-TODOS.md`.
  - **The Kudos Coach connector** (apply after the admin layout file, then deploy the code),
    **repo file only, not applied anywhere yet**: `20261218000100_kudos_coach_connector.sql`. New
    tables only: `kudos_bot_tokens` (a bot token's name, first characters, SHA-256 hash and scopes
    `read` / `draft`; the token itself is never stored; a guard trigger keeps a token unchanged and
    a revoked one revoked), `kudos_bot_calls` (the MCP call log), `kudos_bot_rate_events` (rate
    counters, service role only), `kudos_special_dates` (custom dates and hidden built-ins; checks
    for a real month and day, Feb 29 only repeating or in a leap year) and `kudos_coach_drafts`
    (the bot's drafts; an announcement's optional `gif_url`, checked to be https on a GIF service's
    media host, ≤ 2,048; `post_uncertain` holds a post Slack didn't confirm until an admin resolves
    it; a decided draft never changes; an approved announcement has its Slack message, or an admin
    said it's in the channel). RLS on every one: admins read (never `token_hash`), members, rewards managers
    and anon nothing; writes only through the service role. Service-role functions:
    `kudos_bot_auth()`, `kudos_bot_take()`, `kudos_bot_log_call()`, `kudos_coach_create_draft()`,
    `kudos_coach_edit_draft()`, `kudos_coach_decide_draft()`, `kudos_coach_claim_post()`,
    `kudos_coach_finish_post()`, `kudos_coach_release_post()`, `kudos_coach_resolve_post()`. No existing table, row, policy or
    function changes. Safe to run twice. Decisions: `COACH-TODOS.md`.
  - **Scheduled Coach announcements and holiday sets** (apply after the Coach connector file,
    BEFORE deploying the code that uses it: the app reads the new columns by name), **repo file
    only, not applied anywhere yet**: `20261220000100_kudos_scheduled_announcements.sql`. On
    `kudos_coach_drafts`: `scheduled_for` / `scheduled_by` / `scheduled_at` (all three or none; only
    on an announcement that waits and isn't being posted or held) and `proposed_send_at` (the bot's
    suggested time; announcements only; a prefill), a partial index for the cron, and the trigger
    `kudos_coach_drafts_schedule_end` (a posting claim or a decision ends a schedule). New
    service-role functions: `kudos_coach_schedule_post()`, `kudos_coach_reschedule_post()`,
    `kudos_coach_unschedule_post()` and `kudos_coach_claim_scheduled()` (the cron: due drafts, FOR
    UPDATE SKIP LOCKED, one attempt each, the same 5-minute lease as `kudos_coach_claim_post()`);
    `kudos_coach_create_draft()` is replaced with the same signature to store `proposed_send_at`.
    `settings.holiday_sets` (`text[]`, default `{secular,jewish}`, only `secular`, `jewish`,
    `other_religious`; admins change it with their own session). The `kudos_special_dates`
    `builtin_key` check is dropped and added again with the ten new Jewish holidays' keys. No row
    changes meaning; RLS unchanged (admins read, the service role writes); nothing for anon. Safe
    to run twice. Decisions: `SCHEDULED-TODOS.md`.
  - **V1 launch hardening** (apply after the scheduled announcements file, BEFORE deploying the code
    that uses it), **repo file only, not applied anywhere yet**:
    `20261221000100_kudos_v1_launch_hardening.sql`. (1) The 70 Kudos SELECT policies that called
    `is_admin()`, `is_member()`, `can_fulfil_rewards()` or `my_person_id()` bare are dropped and made
    again with the same conditions as `(select public.is_admin())` and so on, so Postgres runs each
    check once per statement instead of once per row (the shop's list took 7.8 s for a regular
    teammate, past the 8 s timeout under any load). Nobody sees more or less. **Write new policies
    this way**: `test/db/launch-hardening.test.ts` fails on a bare one. (2)
    `settings.blocked_gift_card_groups` (default `{food_and_drink}`), its gift cards archived,
    `kudos_set_gift_card_group_block()`, and `kudos_add_catalog_gift_card()` (the sync's new cards,
    refused while their group is blocked). (3) `kudos_notification_prefs.request_digest` (default on)
    and `settings.last_requests_digest_week_start`. (4) `prize_sourcing.bot_checked_at` / `bot_result` /
    `bot_note` / `shipping_cents` / `shipping_was_cents` / `shipping_changed_at`, with
    `kudos_record_bot_check()` and `kudos_ack_shipping_change()`; `kudos_record_price_check()` is
    replaced with the same signature so a daily bot check never repeats a waiting or dismissed review.
    The new functions are service role only. Safe to run twice. Decisions: `V1-HARDENING-TODOS.md`.
  - **Order tracking and delivery details** (apply after the V1 launch hardening file, BEFORE deploying the
    code that uses it), **repo file only, not applied anywhere yet**:
    `20261228000100_kudos_order_tracking.sql`. (1) Delivery columns on `redemptions` and `direct_gifts`
    (`ship_no_unit`, `ship_address_type`, `ship_business_hours`, `ship_leave_at`, `ship_gate_code`,
    `ship_validation`; null on older rows), checked for new orders by `kudos_clean_delivery()`. (2)
    `kudos_saved_addresses` (one per person; RLS: that person and `is_admin()`, never rewards managers;
    select only) and `kudos_address_checks` (the review step: who, and hashes, never an address; service
    role only). (3) `kudos_order_claims` (RLS: `can_fulfil_rewards()`, select only), `gift_orders.retailer` /
    `points_value_cents` / `over_price_ack_by`, `prize_sourcing.backup_buy_url` / `backup_supplier` (admins'
    column grants extended; a check refuses Amazon). (4) `kudos_status_links` and `kudos_order_dms`
    (service role only). New service-role functions: `kudos_place_redemption()` (the checkout, and the saved
    address in the same transaction), `kudos_save_my_address()`, `kudos_start_address_check()`,
    `kudos_claim_order()`, `kudos_release_order()`, `kudos_record_purchase()`, `kudos_ship_order()`,
    `kudos_status_link()`, `kudos_status_by_hash()`, `kudos_claim_order_dm()`, `kudos_finish_order_dm()`,
    `kudos_confirm_gift_delivery()`. Replaced with the same signature: `transition_redemption()` (for things
    we ship: ordered needs the claimed purchase, shipped the tracking, delivered comes after shipped, and
    a claimed one can't be declined), `kudos_request_redemption()`, `kudos_create_direct_gift()`,
    `kudos_confirm_direct_gift_address()`, `kudos_finish_direct_gift()`; `kudos_record_gift_order()`,
    `kudos_ship_gift()`, `kudos_record_direct_gift_order()` and `kudos_ship_direct_gift()` now only refuse.
    Every order function locks the order's own row first. No existing row changes. Safe to run twice.
    Don't run an older migration again after it: it would put the older functions back. Decisions:
    `ORDER-TRACKING-TODOS.md`.
    `20261229000100_kudos_product_types.sql`. (1) `prizes.product_type` with its fixed list
    (`prizes_product_type_check`). (2) `save_prize()` replaced with the same signature and grants
    (service role only), now also setting `product_type` when it's sent. (3) The 30 starter gifts' types,
    matched by `prize_sourcing.seed_key`, only where null. Apply it before the code. Safe to run twice.
    `20261229000200_kudos_starter_shelf_more.sql`, right after it: 18 more starter gifts as unpublished
    drafts, matched by `seed_key` (a rerun adds nothing). Generated by `npm run seed:premium`.
  - The full catalog, **repo files only, not applied anywhere yet**, after the two above and after the deploy
    that has `public/prize-photos` (rows only: no table, policy, grant or function changes; generated by
    `npm run seed:premium`; each safe to run twice):
    `20261230000100_kudos_catalog_drafts.sql`: the 18 drafts checked (Dec 30, 2026) and published with their
    photo; once per gift (its price check says it ran), only where the seeded value is still there.
    `20261230000200_kudos_catalog_expansion.sql`: 46 more gifts, published, matched by `seed_key`.
    `20261230000300_kudos_catalog_refresh.sql`: the first 30: 21 backup links, 4 new prices (a waiting price
    review is superseded), two hidden for stock; applies once.
- `seed.sql` — **fake** staging/local data (15 fictional example.com employees, birthdays,
  work anniversaries, ~8 weeks of kudos, and for Phase 2 the example prize catalogue, a points
  history and redemptions in every status). Generated by `npm run seed:generate`; never load it
  into production. It never contains gift-card codes.

## Run locally (needs Docker)

```bash
npx supabase start      # starts local Postgres + Auth
npx supabase db reset   # applies migrations/ then seed.sql
```

## Staging (hosted Supabase project)

```bash
npx supabase login
npx supabase link --project-ref <staging-project-ref>
npx supabase db push                  # applies migrations/
npx supabase db push --include-seed   # applies migrations/ and loads seed.sql (staging only)
```

Or open the staging project's **SQL Editor**, paste each file in `migrations/` in order, then
paste `seed.sql`.

## Tests

`npm test` loads every migration and the seed into an in-memory Postgres (PGlite) with the
Supabase roles and Storage tables stubbed, then checks that row level security is on for every
table and that the policies behave (anon sees nothing, members read the feed, only admins
write, gift-card codes are visible to the requester and admins only), and runs the points
functions (allowance, holds, releases, spends, stock, adjustments, append-only ledger).
