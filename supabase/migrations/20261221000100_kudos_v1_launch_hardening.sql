-- Kudos V1 launch hardening (feat/kudos-v1-hardening, Avi Dec 21, 2026). Repo file only: apply it by
-- hand in the SQL editor, right after 20261220000100_kudos_scheduled_announcements.sql and BEFORE
-- deploying the code that uses it (the app reads and writes the new columns by name). Safe to run
-- more than once. It touches only Kudos objects (the shared Supabase project has other apps' tables)
-- and gives nobody access to anything they couldn't read or write before.
--
--   1. Row level security, the same rules but fast: every Kudos SELECT policy called is_admin(),
--      is_member(), can_fulfil_rewards() and my_person_id() bare, so Postgres ran them (each joins
--      auth.users, auth.identities and people) once per row, and per child row of a prize. The
--      shop's list took 7.8 s for a regular teammate, right at the 8 s statement timeout. Written as
--      (select …) they run once per statement. Who sees what doesn't change: the conditions are the
--      same ones (test/db/launch-hardening.test.ts compares each with the policy it replaces).
--   2. Blocked gift card groups: settings.blocked_gift_card_groups (default food_and_drink: the
--      restaurants aren't kosher), its cards archived now, kudos_set_gift_card_group_block() for the
--      admin's switch, and kudos_add_catalog_gift_card() (the Tremendous sync's new cards: refused
--      when their group is blocked). The sync adds and shows nothing from a blocked group.
--   3. The weekly requests digest: kudos_notification_prefs.request_digest (each person's switch,
--      on by default) and settings.last_requests_digest_week_start (one digest a week).
--   4. The daily price and shipping check: what the bot last saw per gift (prize_sourcing.bot_* and
--      shipping_*), kudos_record_bot_check() (through kudos_record_price_check(), so the threshold,
--      the points rule and the Price review list decide as before) and kudos_ack_shipping_change().
--      A bot check never changes points, and never the regular cost either: only an admin does.

-- ---------------------------------------------------------------------------
-- 1a. The prize tables (the shop's list)
-- ---------------------------------------------------------------------------

drop policy if exists prize_denominations_select on public.prize_denominations;
create policy prize_denominations_select on public.prize_denominations
  for select to authenticated
  using ((select public.is_admin()) or ((select public.is_member()) and (exists (select 1 from public.prizes p where p.id = prize_denominations.prize_id and p.is_published and not p.is_archived and not p.stock_hidden))));

drop policy if exists prize_denominations_select_fulfilment on public.prize_denominations;
create policy prize_denominations_select_fulfilment on public.prize_denominations
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

drop policy if exists prize_images_select on public.prize_images;
create policy prize_images_select on public.prize_images
  for select to authenticated
  using ((select public.is_admin()) or ((select public.is_member()) and (exists (select 1 from public.prizes p where p.id = prize_images.prize_id and p.is_published and not p.is_archived and not p.stock_hidden))));

drop policy if exists prize_images_select_fulfilment on public.prize_images;
create policy prize_images_select_fulfilment on public.prize_images
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

drop policy if exists prize_variants_select on public.prize_variants;
create policy prize_variants_select on public.prize_variants
  for select to authenticated
  using ((select public.is_admin()) or ((select public.is_member()) and (exists (select 1 from public.prizes p where p.id = prize_variants.prize_id and p.is_published and not p.is_archived and not p.stock_hidden))));

drop policy if exists prize_variants_select_fulfilment on public.prize_variants;
create policy prize_variants_select_fulfilment on public.prize_variants
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

drop policy if exists prizes_select on public.prizes;
create policy prizes_select on public.prizes
  for select to authenticated
  using ((select public.is_admin()) or ((select public.is_member()) and is_published and not is_archived and not stock_hidden));

drop policy if exists prizes_select_fulfilment on public.prizes;
create policy prizes_select_fulfilment on public.prizes
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

-- ---------------------------------------------------------------------------
-- 1b. Every other Kudos SELECT policy (the same change; tables A to Z)
-- ---------------------------------------------------------------------------

drop policy if exists admin_allowlist_select_admins on public.admin_allowlist;
create policy admin_allowlist_select_admins on public.admin_allowlist
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists celebrations_select_admins on public.celebrations;
create policy celebrations_select_admins on public.celebrations
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists direct_gifts_select_admins on public.direct_gifts;
create policy direct_gifts_select_admins on public.direct_gifts
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists direct_gifts_select_fulfilment on public.direct_gifts;
create policy direct_gifts_select_fulfilment on public.direct_gifts
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

drop policy if exists gift_orders_select_admins on public.gift_orders;
create policy gift_orders_select_admins on public.gift_orders
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists gift_orders_select_fulfilment on public.gift_orders;
create policy gift_orders_select_fulfilment on public.gift_orders
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

drop policy if exists kudos_select_members on public.kudos;
create policy kudos_select_members on public.kudos
  for select to authenticated
  using ((select public.is_member()));

drop policy if exists kudos_analytics_segments_select on public.kudos_analytics_segments;
create policy kudos_analytics_segments_select on public.kudos_analytics_segments
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_announcement_gifs_select_admins on public.kudos_announcement_gifs;
create policy kudos_announcement_gifs_select_admins on public.kudos_announcement_gifs
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_award_givers_select on public.kudos_award_givers;
create policy kudos_award_givers_select on public.kudos_award_givers
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists kudos_award_grants_select on public.kudos_award_grants;
create policy kudos_award_grants_select on public.kudos_award_grants
  for select to authenticated
  using ((select public.is_member()));

drop policy if exists kudos_awards_select on public.kudos_awards;
create policy kudos_awards_select on public.kudos_awards
  for select to authenticated
  using ((select public.is_member()));

drop policy if exists kudos_bot_calls_select_admin on public.kudos_bot_calls;
create policy kudos_bot_calls_select_admin on public.kudos_bot_calls
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_bot_tokens_select_admin on public.kudos_bot_tokens;
create policy kudos_bot_tokens_select_admin on public.kudos_bot_tokens
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_celebration_days_select on public.kudos_celebration_days;
create policy kudos_celebration_days_select on public.kudos_celebration_days
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_celebration_prefs_select on public.kudos_celebration_prefs;
create policy kudos_celebration_prefs_select on public.kudos_celebration_prefs
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists kudos_celebration_rewards_select on public.kudos_celebration_rewards;
create policy kudos_celebration_rewards_select on public.kudos_celebration_rewards
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists kudos_challenge_claims_select on public.kudos_challenge_claims;
create policy kudos_challenge_claims_select on public.kudos_challenge_claims
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists kudos_challenge_groups_select on public.kudos_challenge_groups;
create policy kudos_challenge_groups_select on public.kudos_challenge_groups
  for select to authenticated
  using ((select public.is_admin()) or public.kudos_challenge_visible(challenge_id));

drop policy if exists kudos_challenges_select on public.kudos_challenges;
create policy kudos_challenges_select on public.kudos_challenges
  for select to authenticated
  using ((select public.is_admin()) or public.kudos_challenge_visible(id));

drop policy if exists kudos_coach_drafts_select_admin on public.kudos_coach_drafts;
create policy kudos_coach_drafts_select_admin on public.kudos_coach_drafts
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_export_log_select on public.kudos_export_log;
create policy kudos_export_log_select on public.kudos_export_log
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_external_recipients_select on public.kudos_external_recipients;
create policy kudos_external_recipients_select on public.kudos_external_recipients
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_external_recognitions_select on public.kudos_external_recognitions;
create policy kudos_external_recognitions_select on public.kudos_external_recognitions
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_gif_settings_select_admins on public.kudos_gif_settings;
create policy kudos_gif_settings_select_admins on public.kudos_gif_settings
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_group_members_select on public.kudos_group_members;
create policy kudos_group_members_select on public.kudos_group_members
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists kudos_groups_select on public.kudos_groups;
create policy kudos_groups_select on public.kudos_groups
  for select to authenticated
  using ((select public.is_admin()) or (exists (select 1 from public.kudos_group_members m where m.group_id = kudos_groups.id and m.person_id = (select public.my_person_id()))));

drop policy if exists kudos_notification_prefs_select on public.kudos_notification_prefs;
create policy kudos_notification_prefs_select on public.kudos_notification_prefs
  for select to authenticated
  using (person_id = (select public.my_person_id()) or (select public.is_admin()));

drop policy if exists kudos_qr_code_groups_select on public.kudos_qr_code_groups;
create policy kudos_qr_code_groups_select on public.kudos_qr_code_groups
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_qr_code_people_select on public.kudos_qr_code_people;
create policy kudos_qr_code_people_select on public.kudos_qr_code_people
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_qr_codes_select on public.kudos_qr_codes;
create policy kudos_qr_codes_select on public.kudos_qr_codes
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_recipients_select_members on public.kudos_recipients;
create policy kudos_recipients_select_members on public.kudos_recipients
  for select to authenticated
  using ((select public.is_member()));

drop policy if exists kudos_reminder_dms_select on public.kudos_reminder_dms;
create policy kudos_reminder_dms_select on public.kudos_reminder_dms
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_special_dates_select_admin on public.kudos_special_dates;
create policy kudos_special_dates_select_admin on public.kudos_special_dates
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_survey_answers_select_attributed on public.kudos_survey_answers;
create policy kudos_survey_answers_select_attributed on public.kudos_survey_answers
  for select to authenticated
  using ((select public.is_admin()) and (exists (select 1 from public.kudos_survey_responses r where r.id = kudos_survey_answers.response_id and r.person_id is not null)));

drop policy if exists kudos_survey_audience_select on public.kudos_survey_audience;
create policy kudos_survey_audience_select on public.kudos_survey_audience
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists kudos_survey_completions_select on public.kudos_survey_completions;
create policy kudos_survey_completions_select on public.kudos_survey_completions
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists kudos_survey_invites_select on public.kudos_survey_invites;
create policy kudos_survey_invites_select on public.kudos_survey_invites
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists kudos_survey_questions_select on public.kudos_survey_questions;
create policy kudos_survey_questions_select on public.kudos_survey_questions
  for select to authenticated
  using ((select public.is_admin()) or public.kudos_survey_invited(survey_id));

drop policy if exists kudos_survey_responses_select_attributed on public.kudos_survey_responses;
create policy kudos_survey_responses_select_attributed on public.kudos_survey_responses
  for select to authenticated
  using ((select public.is_admin()) and person_id is not null);

drop policy if exists kudos_survey_rounds_select on public.kudos_survey_rounds;
create policy kudos_survey_rounds_select on public.kudos_survey_rounds
  for select to authenticated
  using ((select public.is_admin()) or public.kudos_survey_round_invited(id));

drop policy if exists kudos_surveys_select on public.kudos_surveys;
create policy kudos_surveys_select on public.kudos_surveys
  for select to authenticated
  using ((select public.is_admin()) or public.kudos_survey_invited(id));

drop policy if exists kudos_type_gifs_select on public.kudos_type_gifs;
create policy kudos_type_gifs_select on public.kudos_type_gifs
  for select to authenticated
  using ((select public.is_admin()) or (select public.is_member()));

drop policy if exists kudos_type_messages_select on public.kudos_type_messages;
create policy kudos_type_messages_select on public.kudos_type_messages
  for select to authenticated
  using ((select public.is_admin()) or (select public.is_member()));

drop policy if exists kudos_types_select on public.kudos_types;
create policy kudos_types_select on public.kudos_types
  for select to authenticated
  using ((select public.is_admin()) or (select public.is_member()));

drop policy if exists people_select_members on public.people;
create policy people_select_members on public.people
  for select to authenticated
  using ((select public.is_member()));

drop policy if exists people_giving_settings_select on public.people_giving_settings;
create policy people_giving_settings_select on public.people_giving_settings
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists points_ledger_select on public.points_ledger;
create policy points_ledger_select on public.points_ledger
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()) or giver_id = (select public.my_person_id()));

drop policy if exists points_requests_select_admins on public.points_requests;
create policy points_requests_select_admins on public.points_requests
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists prize_price_checks_select_admins on public.prize_price_checks;
create policy prize_price_checks_select_admins on public.prize_price_checks
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists prize_price_reviews_select_admins on public.prize_price_reviews;
create policy prize_price_reviews_select_admins on public.prize_price_reviews
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists prize_sourcing_select_admins on public.prize_sourcing;
create policy prize_sourcing_select_admins on public.prize_sourcing
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists prize_sourcing_select_fulfilment on public.prize_sourcing;
create policy prize_sourcing_select_fulfilment on public.prize_sourcing
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

drop policy if exists redemption_codes_select_own_or_admin on public.redemption_codes;
create policy redemption_codes_select_own_or_admin on public.redemption_codes
  for select to authenticated
  using ((select public.is_admin()) or (exists (select 1 from public.redemptions r where r.id = redemption_codes.redemption_id and r.person_id = (select public.my_person_id()))));

drop policy if exists redemptions_select_fulfilment on public.redemptions;
create policy redemptions_select_fulfilment on public.redemptions
  for select to authenticated
  using ((select public.can_fulfil_rewards()));

drop policy if exists redemptions_select_own_or_admin on public.redemptions;
create policy redemptions_select_own_or_admin on public.redemptions
  for select to authenticated
  using ((select public.is_admin()) or person_id = (select public.my_person_id()));

drop policy if exists settings_select_admins on public.settings;
create policy settings_select_admins on public.settings
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists slack_event_receipts_select_admins on public.slack_event_receipts;
create policy slack_event_receipts_select_admins on public.slack_event_receipts
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists values_select_members on public."values";
create policy values_select_members on public."values"
  for select to authenticated
  using ((select public.is_member()));

-- ---------------------------------------------------------------------------
-- 1c. The Kudos buckets in Storage (the same change; only policies named kudos_*)
-- ---------------------------------------------------------------------------

drop policy if exists kudos_branding_select on storage.objects;
create policy kudos_branding_select on storage.objects
  for select to authenticated
  using (bucket_id = 'kudos-branding' and (select public.is_admin()));

drop policy if exists kudos_challenge_evidence_select on storage.objects;
create policy kudos_challenge_evidence_select on storage.objects
  for select to authenticated
  using (bucket_id = 'kudos-challenge-evidence' and ((select public.is_admin()) or (exists (select 1 from public.kudos_challenge_claims x where x.evidence_path = objects.name and x.person_id = (select public.my_person_id())))));

drop policy if exists kudos_prize_images_select on storage.objects;
create policy kudos_prize_images_select on storage.objects
  for select to authenticated
  using (bucket_id = 'kudos-prize-images' and ((select public.is_admin()) or ((select public.is_member()) and (exists (select 1 from (public.prize_images i join public.prizes p on (p.id = i.prize_id)) where i.storage_path = objects.name and p.is_published and not p.is_archived and not p.stock_hidden)))));

-- ---------------------------------------------------------------------------
-- 2. Blocked gift card groups
-- ---------------------------------------------------------------------------

alter table public.settings add column if not exists blocked_gift_card_groups text[] not null default '{food_and_drink}';

alter table public.settings drop constraint if exists kudos_settings_blocked_gift_card_groups_check;
alter table public.settings add constraint kudos_settings_blocked_gift_card_groups_check check (
  cardinality(blocked_gift_card_groups) <= 50
  and array_position(blocked_gift_card_groups, null) is null
  and array_to_string(blocked_gift_card_groups, ',') ~ '^([a-z0-9_]{1,60}(,[a-z0-9_]{1,60})*)?$'
);

comment on column public.settings.blocked_gift_card_groups is
  'Gift card groups (prizes.gift_card_group) the shop never offers: the Tremendous sync adds and shows none of their cards. Default food_and_drink (the restaurants aren''t kosher). Changed by admins through kudos_set_gift_card_group_block().';

-- Every card of a blocked group leaves the shop now. Archived, not deleted (requests point at them)
-- and not stock_hidden (the sync shows a stock-hidden card again; it never touches an archived one).
-- Running this file again archives only what is still blocked then.
update public.prizes z set is_archived = true
from public.settings s
where s.id and z.type = 'gift_card' and not z.is_archived and z.gift_card_group = any (s.blocked_gift_card_groups);

-- An admin blocks or unblocks a group (service role, after assertAdmin()). Blocking also archives
-- its cards in the same step; unblocking restores none of them (an admin picks which to restore).
-- {"changed": …, "archived": how many cards left the shop}.
create or replace function public.kudos_set_gift_card_group_block(p_group text, p_blocked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  groups text[];
  was boolean;
  n integer := 0;
begin
  if not trusted then
    raise exception 'Only the Kudos server can change the blocked gift card groups' using errcode = '42501';
  end if;
  if p_group is null or p_group !~ '^[a-z0-9_]{1,60}$' then
    raise exception 'Pick a gift card group';
  end if;
  if p_blocked is null then
    raise exception 'Block or unblock';
  end if;
  select s.blocked_gift_card_groups into groups from public.settings s where s.id for update;
  was := p_group = any (groups);
  if p_blocked and not was then
    update public.settings s set blocked_gift_card_groups = array_append(groups, p_group) where s.id;
  elsif not p_blocked and was then
    update public.settings s set blocked_gift_card_groups = array_remove(groups, p_group) where s.id;
  end if;
  if p_blocked then
    -- Locked in id order, as kudos_reorder_prizes() does, so the two can't deadlock.
    perform 1 from public.prizes z
    where z.type = 'gift_card' and not z.is_archived and z.gift_card_group = p_group
    order by z.id for no key update;
    update public.prizes z set is_archived = true
    where z.type = 'gift_card' and not z.is_archived and z.gift_card_group = p_group;
    get diagnostics n = row_count;
  end if;
  return jsonb_build_object('changed', was is distinct from p_blocked, 'archived', n);
end;
$$;

revoke execute on function public.kudos_set_gift_card_group_block(text, boolean) from public, anon, authenticated;
grant execute on function public.kudos_set_gift_card_group_block(text, boolean) to service_role;

-- A new card from the Tremendous sync, with its group, in one transaction (save_prize() with
-- p_is_new). False, and nothing saved, when the group is blocked now: the settings row is locked for
-- share first, so an admin blocking the group at the same moment either stops the card here or
-- archives it in kudos_set_gift_card_group_block() right after.
create or replace function public.kudos_add_catalog_gift_card(p_prize_id uuid, p_plan jsonb, p_group text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  blocked text[];
begin
  if not trusted then
    raise exception 'Only the Kudos server can add catalog gift cards' using errcode = '42501';
  end if;
  if p_group is null or p_plan -> 'prize' ->> 'type' is distinct from 'gift_card' then
    raise exception 'A gift card and its group are required';
  end if;
  select s.blocked_gift_card_groups into blocked from public.settings s where s.id for share;
  if p_group = any (blocked) then
    return false;
  end if;
  perform public.save_prize(p_prize_id, true, p_plan);
  update public.prizes z set gift_card_group = p_group where z.id = p_prize_id;
  return true;
end;
$$;

revoke execute on function public.kudos_add_catalog_gift_card(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.kudos_add_catalog_gift_card(uuid, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. The weekly requests digest
-- ---------------------------------------------------------------------------

alter table public.kudos_notification_prefs add column if not exists request_digest boolean not null default true;

comment on column public.kudos_notification_prefs.request_digest is
  'The weekly email of waiting and recently handled reward requests (/api/cron/requests-digest). On by default.';

alter table public.settings add column if not exists last_requests_digest_week_start date;

comment on column public.settings.last_requests_digest_week_start is
  'The week (its first day in KUDOS_TIMEZONE) whose requests digest already went out: claimed before sending, so it never goes out twice.';

-- ---------------------------------------------------------------------------
-- 4. The daily price and shipping check
-- ---------------------------------------------------------------------------

alter table public.prize_sourcing add column if not exists bot_checked_at timestamptz;
alter table public.prize_sourcing add column if not exists bot_result text;
alter table public.prize_sourcing add column if not exists bot_note text;
alter table public.prize_sourcing add column if not exists shipping_cents integer;
alter table public.prize_sourcing add column if not exists shipping_was_cents integer;
alter table public.prize_sourcing add column if not exists shipping_changed_at timestamptz;

alter table public.prize_sourcing drop constraint if exists prize_sourcing_bot_check;
alter table public.prize_sourcing add constraint prize_sourcing_bot_check check (
  (bot_result is null or bot_result in ('ok', 'manual'))
  and (bot_result is null) = (bot_checked_at is null)
  and (bot_note is null or char_length(bot_note) <= 300)
);
alter table public.prize_sourcing drop constraint if exists prize_sourcing_shipping_check;
alter table public.prize_sourcing add constraint prize_sourcing_shipping_check check (
  (shipping_cents is null or shipping_cents between 0 and 100000000)
  and (shipping_was_cents is null or shipping_was_cents between 0 and 100000000)
  and (shipping_was_cents is null) = (shipping_changed_at is null)
  and (shipping_was_cents is null or shipping_cents is not null)
);

comment on column public.prize_sourcing.bot_checked_at is 'When the daily price check last looked at the buy link (last_checked_at is the last check that read something).';
comment on column public.prize_sourcing.bot_result is 'ok: it read the page. manual: it couldn''t (blocked, no price on the page, …), so an admin has to look; bot_note says why.';
comment on column public.prize_sourcing.shipping_cents is 'Shipping the store page showed the bot (0 = free); null = it never showed any.';
comment on column public.prize_sourcing.shipping_was_cents is 'Shipping before a change an admin hasn''t seen yet (kudos_ack_shipping_change() clears it); null = nothing to look at.';

-- kudos_record_price_check(), the same signature and rules, plus what a check that runs every day
-- needs (both only for p_checked_by = 'bot'; an admin's check works exactly as before):
--   - the same new price again leaves the review that's already waiting alone (not a new one a day);
--   - a price an admin dismissed doesn't come back the next morning (another price does).
create or replace function public.kudos_record_price_check(
  p_prize_id uuid,
  p_observed_cents integer,
  p_regular_cents integer,
  p_stock_status text,
  p_on_sale boolean,
  p_source text,
  p_checked_by text,
  p_actor text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cfg public.settings;
  prize public.prizes;
  src public.prize_sourcing;
  chk public.prize_price_checks;
  rev public.prize_price_reviews;
  last_decided public.prize_price_reviews;
  v_regular integer;
  v_points integer;
  v_jump boolean;
begin
  if p_checked_by is null or p_checked_by not in ('admin', 'bot') then
    raise exception 'A price check is recorded by an admin or the bot';
  end if;
  if p_stock_status is null or p_stock_status not in ('in_stock', 'out_of_stock', 'discontinued', 'unknown') then
    raise exception 'Pick a stock status';
  end if;
  if p_observed_cents is null and p_stock_status = 'in_stock' then
    raise exception 'Enter the price you saw';
  end if;

  select * into prize from public.prizes z where z.id = p_prize_id for update;
  if not found then
    raise exception 'That gift doesn''t exist anymore';
  end if;
  select * into src from public.prize_sourcing s where s.prize_id = p_prize_id for update;
  if not found then
    raise exception 'Add the gift''s buying details first';
  end if;
  select * into cfg from public.settings s where s.id;

  insert into public.prize_price_checks (prize_id, observed_cents, regular_cents, stock_status, on_sale, source, checked_by, actor, note)
  values (
    p_prize_id, p_observed_cents, p_regular_cents, p_stock_status, coalesce(p_on_sale, false),
    nullif(btrim(coalesce(p_source, '')), ''), p_checked_by, nullif(btrim(coalesce(p_actor, '')), ''), nullif(btrim(coalesce(p_note, '')), '')
  )
  returning * into chk;

  update public.prize_sourcing s set
    current_cost_cents = coalesce(p_observed_cents, s.current_cost_cents),
    stock_status = p_stock_status,
    on_sale = coalesce(p_on_sale, false),
    price_source = coalesce(chk.source, s.price_source),
    last_checked_at = chk.checked_at
  where s.prize_id = p_prize_id;

  if p_stock_status in ('out_of_stock', 'discontinued') then
    update public.prizes z set stock_hidden = true where z.id = p_prize_id;
  elsif p_stock_status = 'in_stock' then
    update public.prizes z set stock_hidden = false where z.id = p_prize_id;
  end if;

  -- The regular price this check says: given, or the price seen when it isn't a sale.
  v_regular := coalesce(p_regular_cents, case when not coalesce(p_on_sale, false) then p_observed_cents end);
  -- A waiting review for another regular price is out of date now (the price moved again, or went
  -- back): it can't be accepted any more.
  if v_regular is not null and prize.type = 'premium_gift' then
    update public.prize_price_reviews r set status = 'superseded'
    where r.prize_id = p_prize_id and r.status = 'pending' and r.new_cost_cents is distinct from v_regular;
  end if;
  if v_regular is not null and v_regular is distinct from src.regular_cost_cents and prize.type = 'premium_gift' then
    v_points := public.kudos_points_for_cost(v_regular, cfg.premium_markup, cfg.dollars_per_point);
    if v_points > 1000000 then
      raise exception 'That regular price would be more than 1,000,000 points. Check the price you entered';
    end if;
    v_jump := src.regular_cost_cents is null
      or abs(v_regular - src.regular_cost_cents)::bigint * 100 > src.regular_cost_cents::bigint * cfg.price_review_threshold_pct;
    if v_points is not null and (v_points is distinct from prize.point_cost or v_jump) then
      if p_checked_by = 'bot' then
        select * into last_decided from public.prize_price_reviews r
        where r.prize_id = p_prize_id and r.status in ('accepted', 'dismissed')
        order by r.decided_at desc, r.id limit 1;
      end if;
      if p_checked_by = 'bot' and exists (
        select 1 from public.prize_price_reviews r
        where r.prize_id = p_prize_id and r.status = 'pending' and r.new_cost_cents = v_regular and r.new_points = v_points
          and r.old_points is not distinct from prize.point_cost and r.old_cost_cents is not distinct from src.regular_cost_cents
      ) then
        null; -- The same change is already waiting for an admin.
      elsif p_checked_by = 'bot' and last_decided.status = 'dismissed' and last_decided.new_cost_cents = v_regular and last_decided.new_points = v_points then
        null; -- An admin already said no to this price.
      else
        update public.prize_price_reviews r set status = 'superseded' where r.prize_id = p_prize_id and r.status = 'pending';
        insert into public.prize_price_reviews (prize_id, price_check_id, old_cost_cents, new_cost_cents, old_points, new_points)
        values (p_prize_id, chk.id, src.regular_cost_cents, v_regular, prize.point_cost, v_points)
        returning * into rev;
      end if;
    else
      update public.prize_sourcing s set regular_cost_cents = v_regular where s.prize_id = p_prize_id;
    end if;
  end if;

  return jsonb_build_object(
    'check', to_jsonb(chk),
    'review', case when rev.id is null then null else to_jsonb(rev) end,
    'hidden', (select z.stock_hidden from public.prizes z where z.id = p_prize_id)
  );
end;
$$;
revoke execute on function public.kudos_record_price_check(uuid, integer, integer, text, boolean, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kudos_record_price_check(uuid, integer, integer, text, boolean, text, text, text, text) to service_role;

-- What the daily check saw on one gift's page, in one transaction under the gift's lock.
--   p_result 'ok': the price and stock go through kudos_record_price_check() (checked by the bot),
--     so a change that moves the points or passes the threshold waits for an admin. The regular cost
--     itself stays the admin's: a smaller move is history only (small moves add up until they need
--     a review). A page that says nothing about stock leaves the saved stock as it was, and a gift an
--     admin marked discontinued stays that way (hidden) whatever the page says.
--   p_result 'manual': the page couldn't be read (blocked, no price on it, …). It's recorded in the
--     history with the reason and marked for an admin; the saved price, stock and last check stay
--     as they were, because nothing was learned.
-- Shipping (only when the page showed it; 0 = free): the first one seen is kept. A change from free
-- to paid or back, or by more than settings.price_review_threshold_pct, is flagged for an admin with
-- what it was before; a smaller one is left out (small moves add up until they are flagged).
-- Returns kudos_record_price_check()'s answer plus "shipping_changed".
create or replace function public.kudos_record_bot_check(
  p_prize_id uuid,
  p_result text,
  p_observed_cents integer,
  p_regular_cents integer,
  p_stock_status text,
  p_on_sale boolean,
  p_shipping_cents integer,
  p_source text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
  src public.prize_sourcing;
  threshold integer;
  done jsonb;
  v_ship integer;
  v_was integer;
  v_changed_at timestamptz;
  v_changed boolean := false;
  v_stock text := p_stock_status;
begin
  if not trusted then
    raise exception 'Only the Kudos server can record the price bot''s checks' using errcode = '42501';
  end if;
  if p_result is null or p_result not in ('ok', 'manual') then
    raise exception 'A bot check is ok or manual';
  end if;
  if p_shipping_cents is not null and p_shipping_cents not between 0 and 100000000 then
    raise exception 'That shipping cost isn''t valid';
  end if;
  -- The gift, then its buying details: the same order as kudos_record_price_check() (no deadlock).
  perform 1 from public.prizes z where z.id = p_prize_id for update;
  select * into src from public.prize_sourcing s where s.prize_id = p_prize_id for update;
  select s.price_review_threshold_pct into threshold from public.settings s where s.id;

  if p_result = 'manual' then
    done := public.kudos_record_price_check(p_prize_id, null, null, 'unknown', false, p_source, 'bot', 'price-check', left(p_note, 500));
    update public.prize_sourcing s set
      stock_status = src.stock_status,
      on_sale = src.on_sale,
      price_source = src.price_source,
      last_checked_at = src.last_checked_at,
      bot_checked_at = now(),
      bot_result = 'manual',
      bot_note = nullif(btrim(left(coalesce(p_note, ''), 300)), '')
    where s.prize_id = p_prize_id;
    return done || jsonb_build_object('shipping_changed', false);
  end if;

  if src.stock_status = 'discontinued' then
    v_stock := 'unknown';
  end if;
  done := public.kudos_record_price_check(p_prize_id, p_observed_cents, p_regular_cents, v_stock, p_on_sale, p_source, 'bot', 'price-check', left(p_note, 500));

  v_ship := src.shipping_cents;
  v_was := src.shipping_was_cents;
  v_changed_at := src.shipping_changed_at;
  if p_shipping_cents is not null then
    if src.shipping_cents is null then
      v_ship := p_shipping_cents;
    elsif (p_shipping_cents = 0) <> (src.shipping_cents = 0)
      or abs(p_shipping_cents - src.shipping_cents)::bigint * 100 > src.shipping_cents::bigint * threshold then
      v_ship := p_shipping_cents;
      v_was := coalesce(src.shipping_was_cents, src.shipping_cents);
      if v_was = v_ship then
        -- Back to what it was before an admin looked: nothing to look at.
        v_was := null;
        v_changed_at := null;
      else
        v_changed_at := now();
        v_changed := true;
      end if;
    end if;
  end if;

  update public.prize_sourcing s set
    regular_cost_cents = src.regular_cost_cents,
    stock_status = case when v_stock = 'unknown' then src.stock_status else s.stock_status end,
    bot_checked_at = now(),
    bot_result = 'ok',
    bot_note = null,
    shipping_cents = v_ship,
    shipping_was_cents = v_was,
    shipping_changed_at = v_changed_at
  where s.prize_id = p_prize_id;
  return done || jsonb_build_object('shipping_changed', v_changed);
end;
$$;

revoke execute on function public.kudos_record_bot_check(uuid, text, integer, integer, text, boolean, integer, text, text) from public, anon, authenticated;
grant execute on function public.kudos_record_bot_check(uuid, text, integer, integer, text, boolean, integer, text, text) to service_role;

-- An admin has seen a shipping change (service role, after assertAdmin()): the flag goes, the new
-- shipping stays as what later checks compare with. False when there was nothing to clear, or it
-- changed again since the page they clicked on (p_seen_cents: the shipping it showed).
create or replace function public.kudos_ack_shipping_change(p_prize_id uuid, p_seen_cents integer, p_actor text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  trusted boolean := (current_setting('role', true) = 'service_role' or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role');
begin
  if not trusted then
    raise exception 'Only the Kudos server can do this' using errcode = '42501';
  end if;
  update public.prize_sourcing s set
    shipping_was_cents = null,
    shipping_changed_at = null,
    updated_by = left(coalesce(nullif(btrim(p_actor), ''), s.updated_by), 320)
  where s.prize_id = p_prize_id and s.shipping_was_cents is not null and s.shipping_cents is not distinct from p_seen_cents;
  return found;
end;
$$;

revoke execute on function public.kudos_ack_shipping_change(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.kudos_ack_shipping_change(uuid, integer, text) to service_role;
