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

export const ALL_TABLES = [...PHASE1_TABLES, ...PHASE2_TABLES, ...GIVING_TABLES, ...REVIEW_FIX_TABLES].sort();
