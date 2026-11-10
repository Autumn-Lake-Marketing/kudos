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

export const ALL_TABLES = [...PHASE1_TABLES, ...PHASE2_TABLES].sort();
