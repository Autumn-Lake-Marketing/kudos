/**
 * Every Kudos Coach limit, as named constants (the database functions in
 * 20261218000100_kudos_coach_connector.sql use the same numbers; test/coach keeps them in sync).
 */

/** Calls per bot token: 60 a minute and 1,000 a day (every MCP request counts). */
export const BOT_LIMITS = { perMinute: 60, perDay: 1000 } as const;

/** Waiting drafts per bot (kudos_coach_create_draft() refuses the 51st). */
export const MAX_PENDING_DRAFTS_PER_BOT = 50;

/** Unauthorized and rate-limited calls logged per token (and for no token) per minute (kudos_bot_log_call()). */
export const MAX_REFUSALS_LOGGED_PER_MINUTE = 20;

/** An admin's claim on posting an announcement lasts this long (kudos_coach_claim_post()). */
export const POST_CLAIM_MINUTES = 5;

/** The largest request body /api/mcp reads. */
export const MAX_MCP_BODY_BYTES = 64 * 1024;

/** Draft text. */
export const MAX_DRAFT_TITLE = 120;
export const MAX_DRAFT_BODY = 2000;
export const MAX_DRAFT_RATIONALE = 1000;
export const MAX_DECLINE_REASON = 500;
export const MAX_AUDIENCE_PEOPLE = 50;
export const MAX_AUDIENCE_GROUPS = 20;
export const MAX_SUGGESTED_POINTS = 100_000;

/** Read tools. */
export const ACTIVITY_DAYS = { default: 7, max: 90 } as const;
export const QUIET_DAYS = { default: 14, max: 90 } as const;
export const UPCOMING_DAYS = { default: 30, max: 366 } as const;
export const RECENT_KUDOS = { default: 20, max: 50 } as const;
/** How far back "last kudos" is looked up for quiet people and teams. */
export const LAST_KUDOS_LOOKBACK_DAYS = 365;
/** Lists in tool output are cut to this many (with `truncated: true`). */
export const MAX_LIST = 200;
export const TOP_PEOPLE = 10;

/** Bots' idempotency keys. */
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,100}$/;
