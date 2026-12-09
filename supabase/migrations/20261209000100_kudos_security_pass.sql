-- Kudos: security pass and foreign key indexes.
-- Repo file only: apply it by hand on staging when Avi says so (see the README), after
-- 20261201000300_kudos_celebrations_export.sql. Safe to run more than once. No rows change, no
-- function body changes, and it touches only Kudos objects (the Supabase project is shared): the 28
-- functions below and 13 new indexes on Kudos tables. Decisions and every caller:
-- SECURITY-PASS-TODOS.md.
--
--   1. A fixed search_path of public, pg_temp on the 28 SECURITY DEFINER functions the Supabase
--      advisor lists as executable by authenticated (they had ''). Every body names the schema of
--      its own tables and functions and pg_catalog is still searched first, so they resolve as
--      before; pg_temp is now explicitly last. The one difference from '': a built-in function or
--      operator call also sees overloads in public, so only a lookalike planted there with a closer
--      matching signature could change one, and planting it takes DDL rights on public.
--   2. Grants, with explicit signatures:
--      - kudos_cancel_redemption(uuid): service role only. It acted for my_person_id() under the
--        member's own session; the web cancel now calls kudos_cancel_redemption_for() through the
--        service role with the person the server matched from the sign-in (as checkout does).
--      - The other 27 stay executable by signed-in users: each refuses on its own a caller without
--        the right role or membership, and the app calls it with the user's own session (or a row
--        level security policy does). Their grants are re-stated as they are: never public or anon.
--      - None becomes SECURITY INVOKER: each reads rows its callers can't (or would recurse
--        through the policy that calls it).
--   3. An index on each Kudos foreign key that had none (13), named <table>_<column>_idx. Plain
--      create index (a migration runs in a transaction; these tables are small).

-- 1. search_path ------------------------------------------------------------------------------

alter function public.kudos_cancel_redemption(uuid) set search_path = public, pg_temp;
alter function public.kudos_challenge_visible(uuid) set search_path = public, pg_temp;
alter function public.kudos_clear_my_birthday() set search_path = public, pg_temp;
alter function public.kudos_close_survey_round(uuid) set search_path = public, pg_temp;
alter function public.kudos_delete_group(uuid) set search_path = public, pg_temp;
alter function public.kudos_delete_segment(uuid) set search_path = public, pg_temp;
alter function public.kudos_my_celebrations() set search_path = public, pg_temp;
alter function public.kudos_rotate_qr_code(uuid, text) set search_path = public, pg_temp;
alter function public.kudos_save_award(uuid, jsonb) set search_path = public, pg_temp;
alter function public.kudos_save_challenge(uuid, jsonb) set search_path = public, pg_temp;
alter function public.kudos_save_group(uuid, jsonb) set search_path = public, pg_temp;
alter function public.kudos_save_qr_code(uuid, jsonb) set search_path = public, pg_temp;
alter function public.kudos_save_segment(uuid, jsonb) set search_path = public, pg_temp;
alter function public.kudos_save_survey(uuid, jsonb) set search_path = public, pg_temp;
alter function public.kudos_set_award_state(uuid, text) set search_path = public, pg_temp;
alter function public.kudos_set_challenge_status(uuid, text) set search_path = public, pg_temp;
alter function public.kudos_set_my_birthday(integer, integer) set search_path = public, pg_temp;
alter function public.kudos_set_my_celebration_prefs(boolean, boolean) set search_path = public, pg_temp;
alter function public.kudos_set_qr_code_active(uuid, boolean) set search_path = public, pg_temp;
alter function public.kudos_set_survey_status(uuid, text) set search_path = public, pg_temp;
alter function public.kudos_survey_invited(uuid) set search_path = public, pg_temp;
alter function public.kudos_survey_results(uuid) set search_path = public, pg_temp;
alter function public.kudos_survey_round_invited(uuid) set search_path = public, pg_temp;
alter function public.kudos_surveys_config() set search_path = public, pg_temp;
alter function public.kudos_visitor_recognitions(uuid, integer) set search_path = public, pg_temp;
alter function public.my_person_id() set search_path = public, pg_temp;
alter function public.points_config() set search_path = public, pg_temp;
alter function public.points_leaderboard(timestamptz, timestamptz, integer) set search_path = public, pg_temp;

-- 2. Grants -----------------------------------------------------------------------------------

-- Locked: service role only.
revoke execute on function public.kudos_cancel_redemption(uuid) from public, anon, authenticated;
grant execute on function public.kudos_cancel_redemption(uuid) to service_role;
comment on function public.kudos_cancel_redemption(uuid) is
  'Service role only since the security pass (20261209000100); nothing calls it. The web and Slack cancel through kudos_cancel_redemption_for() with the person the server matched.';

-- Kept for signed-in users. Admin writers (each refuses unless is_admin() or, for awards,
-- is_super_admin_user(); the service role for crons):
revoke execute on function public.kudos_close_survey_round(uuid) from public, anon;
grant execute on function public.kudos_close_survey_round(uuid) to authenticated, service_role;
revoke execute on function public.kudos_delete_group(uuid) from public, anon;
grant execute on function public.kudos_delete_group(uuid) to authenticated, service_role;
revoke execute on function public.kudos_delete_segment(uuid) from public, anon;
grant execute on function public.kudos_delete_segment(uuid) to authenticated, service_role;
revoke execute on function public.kudos_rotate_qr_code(uuid, text) from public, anon;
grant execute on function public.kudos_rotate_qr_code(uuid, text) to authenticated, service_role;
revoke execute on function public.kudos_save_award(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_award(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.kudos_save_challenge(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_challenge(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.kudos_save_group(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_group(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.kudos_save_qr_code(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_qr_code(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.kudos_save_segment(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_segment(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.kudos_save_survey(uuid, jsonb) from public, anon;
grant execute on function public.kudos_save_survey(uuid, jsonb) to authenticated, service_role;
revoke execute on function public.kudos_set_award_state(uuid, text) from public, anon;
grant execute on function public.kudos_set_award_state(uuid, text) to authenticated, service_role;
revoke execute on function public.kudos_set_challenge_status(uuid, text) from public, anon;
grant execute on function public.kudos_set_challenge_status(uuid, text) to authenticated, service_role;
revoke execute on function public.kudos_set_qr_code_active(uuid, boolean) from public, anon;
grant execute on function public.kudos_set_qr_code_active(uuid, boolean) to authenticated, service_role;
revoke execute on function public.kudos_set_survey_status(uuid, text) from public, anon;
grant execute on function public.kudos_set_survey_status(uuid, text) to authenticated, service_role;

-- Admin and member reads (each answers only an admin, a member, or the service role):
revoke execute on function public.kudos_survey_results(uuid) from public, anon;
grant execute on function public.kudos_survey_results(uuid) to authenticated, service_role;
revoke execute on function public.kudos_surveys_config() from public, anon;
grant execute on function public.kudos_surveys_config() to authenticated, service_role;
revoke execute on function public.kudos_visitor_recognitions(uuid, integer) from public, anon;
grant execute on function public.kudos_visitor_recognitions(uuid, integer) to authenticated, service_role;
revoke execute on function public.points_config() from public, anon;
grant execute on function public.points_config() to authenticated, service_role;
revoke execute on function public.points_leaderboard(timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.points_leaderboard(timestamptz, timestamptz, integer) to authenticated, service_role;

-- The signed-in teammate's own (each acts only for kudos_my_counted_person()):
revoke execute on function public.kudos_clear_my_birthday() from public, anon;
grant execute on function public.kudos_clear_my_birthday() to authenticated, service_role;
revoke execute on function public.kudos_my_celebrations() from public, anon;
grant execute on function public.kudos_my_celebrations() to authenticated, service_role;
revoke execute on function public.kudos_set_my_birthday(integer, integer) from public, anon;
grant execute on function public.kudos_set_my_birthday(integer, integer) to authenticated, service_role;
revoke execute on function public.kudos_set_my_celebration_prefs(boolean, boolean) from public, anon;
grant execute on function public.kudos_set_my_celebration_prefs(boolean, boolean) to authenticated, service_role;

-- Called from row level security policies (each answers only about the caller):
revoke execute on function public.kudos_challenge_visible(uuid) from public, anon;
grant execute on function public.kudos_challenge_visible(uuid) to authenticated, service_role;
revoke execute on function public.kudos_survey_invited(uuid) from public, anon;
grant execute on function public.kudos_survey_invited(uuid) to authenticated, service_role;
revoke execute on function public.kudos_survey_round_invited(uuid) from public, anon;
grant execute on function public.kudos_survey_round_invited(uuid) to authenticated, service_role;
revoke execute on function public.my_person_id() from public, anon;
grant execute on function public.my_person_id() to authenticated, service_role;

-- 3. Foreign key indexes ----------------------------------------------------------------------

create index if not exists kudos_type_id_idx on public.kudos (type_id);
create index if not exists kudos_value_id_idx on public.kudos (value_id);
create index if not exists kudos_award_grants_giver_id_idx on public.kudos_award_grants (giver_id);
create index if not exists kudos_challenge_claims_reviewed_by_person_id_idx on public.kudos_challenge_claims (reviewed_by_person_id);
create index if not exists kudos_export_log_admin_id_idx on public.kudos_export_log (admin_id);
create index if not exists kudos_external_recognitions_giver_id_idx on public.kudos_external_recognitions (giver_id);
create index if not exists kudos_external_recognitions_kudos_id_idx on public.kudos_external_recognitions (kudos_id);
create index if not exists kudos_external_recognitions_moderated_by_person_id_idx on public.kudos_external_recognitions (moderated_by_person_id);
create index if not exists kudos_reminder_dms_person_id_idx on public.kudos_reminder_dms (person_id);
create index if not exists kudos_survey_audience_person_id_idx on public.kudos_survey_audience (person_id);
create index if not exists kudos_survey_responses_person_id_idx on public.kudos_survey_responses (person_id);
create index if not exists kudos_survey_rounds_person_id_idx on public.kudos_survey_rounds (person_id);
create index if not exists points_ledger_kudos_id_idx on public.points_ledger (kudos_id);
