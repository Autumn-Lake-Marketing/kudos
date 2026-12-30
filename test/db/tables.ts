/** Every table the Kudos migrations create, by phase (tests check RLS on each one). */
export const PHASE1_TABLES = ["admin_allowlist", "celebrations", "kudos", "kudos_recipients", "people", "settings", "values"];

export const PHASE2_TABLES = [
  "points_ledger",
  "prize_denominations",
  "prize_images",
  "prize_variants",
  "prizes",
  "redemption_codes",
  "redemptions",
];

/** Giving controls: per-person allowance overrides. */
export const GIVING_TABLES = ["people_giving_settings"];

/** Review fixes: Slack Events API receipts (a retried event runs once), one-time admin points forms. */
export const REVIEW_FIX_TABLES = ["points_requests", "slack_event_receipts"];

/** Slack approvals: the Slack messages admins got about each request (service role only). */
export const SLACK_APPROVAL_TABLES = ["redemption_admin_messages"];

/** Round 1: the premium gift shelf's admin-only data (no grant to anon at all). */
export const PREMIUM_ADMIN_TABLES = ["direct_gifts", "gift_orders", "prize_price_checks", "prize_price_reviews", "prize_sourcing"];

/**
 * Round 1: kudos cards (members read them, admins write). Kudos types and GIFs: their messages and
 * curated GIFs (members read, admins write), the bot posts' GIFs and the GIF settings (admins).
 */
export const KUDOS_TYPE_TABLES = ["kudos_announcement_gifs", "kudos_gif_settings", "kudos_type_gifs", "kudos_type_messages", "kudos_types"];

/** Surveys: config, rounds, invites and completions (admins; members their own), responses and answers (no direct reads of anonymous ones). */
export const SURVEY_TABLES = [
  "kudos_survey_answers",
  "kudos_survey_audience",
  "kudos_survey_completions",
  "kudos_survey_invites",
  "kudos_survey_questions",
  "kudos_survey_responses",
  "kudos_survey_rounds",
  "kudos_surveys",
];

/** Groups, spot awards and challenges: awards and grants (members read), groups, challenges and claims (admins; members theirs), claim DMs (service role only). */
export const AWARD_CHALLENGE_TABLES = [
  "kudos_award_givers",
  "kudos_award_grants",
  "kudos_awards",
  "kudos_challenge_admin_messages",
  "kudos_challenge_claims",
  "kudos_challenge_groups",
  "kudos_challenges",
  "kudos_group_members",
  "kudos_groups",
];

/** QR recognition: codes and the moderation queue (admins), rate counters and moderator DMs (service role only). */
export const QR_TABLES = [
  "kudos_external_recipients",
  "kudos_external_recognitions",
  "kudos_qr_admin_messages",
  "kudos_qr_code_groups",
  "kudos_qr_code_people",
  "kudos_qr_codes",
  "kudos_qr_rate_events",
];

/** Celebrations and export: opt-outs and celebration rewards (admins; members their own), segments and the export log (admins). */
export const CELEBRATION_EXPORT_TABLES = [
  "kudos_analytics_segments",
  "kudos_celebration_days",
  "kudos_celebration_prefs",
  "kudos_celebration_rewards",
  "kudos_export_log",
  "kudos_reminder_dms",
];

/** Admin layout: request notification settings (your own row; admins read all) and the reminder log (service role only). */
export const REQUEST_NOTIFICATION_TABLES = ["kudos_notification_prefs", "kudos_request_reminders"];

/** Kudos Coach connector: bot tokens, the call log, special dates and coach drafts (admins read), rate counters (service role only). */
export const COACH_TABLES = ["kudos_bot_calls", "kudos_bot_rate_events", "kudos_bot_tokens", "kudos_coach_drafts", "kudos_special_dates"];

/**
 * Order tracking: saved addresses (the person and full admins), order claims (admins and rewards
 * managers), status links, stage DMs and address checks (service role only).
 */
export const ORDER_TRACKING_TABLES = ["kudos_address_checks", "kudos_order_claims", "kudos_order_dms", "kudos_saved_addresses", "kudos_status_links"];

/** Tables with no anon grant (reading them as anon is a permission error, not zero rows). */
export const NO_ANON_TABLES = [
  ...PREMIUM_ADMIN_TABLES,
  ...KUDOS_TYPE_TABLES,
  ...SURVEY_TABLES,
  ...AWARD_CHALLENGE_TABLES,
  ...QR_TABLES,
  ...CELEBRATION_EXPORT_TABLES,
  ...REQUEST_NOTIFICATION_TABLES,
  ...COACH_TABLES,
  ...ORDER_TRACKING_TABLES,
];

export const ALL_TABLES = [
  ...PHASE1_TABLES,
  ...PHASE2_TABLES,
  ...GIVING_TABLES,
  ...REVIEW_FIX_TABLES,
  ...SLACK_APPROVAL_TABLES,
  ...PREMIUM_ADMIN_TABLES,
  ...KUDOS_TYPE_TABLES,
  ...SURVEY_TABLES,
  ...AWARD_CHALLENGE_TABLES,
  ...QR_TABLES,
  ...CELEBRATION_EXPORT_TABLES,
  ...REQUEST_NOTIFICATION_TABLES,
  ...COACH_TABLES,
  ...ORDER_TRACKING_TABLES,
].sort();
