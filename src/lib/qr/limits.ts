/**
 * Rate limits for the public QR routes (pure; kudos_qr_take() counts them in the database). Every
 * limit is a named constant here. A lookup is one name search in the picker; a submit is one try
 * at sending the form (counted before the form is checked, so a bot can't try forever).
 */

export const QR_LIMITS = {
  /** Sends per client (IP hash) per code: 5 an hour. */
  submitsPerClient: { limit: 5, seconds: 60 * 60 },
  /** Sends per code: 100 a day. */
  submitsPerCode: { limit: 100, seconds: 24 * 60 * 60 },
  /** Name searches per client per code: 30 in 10 minutes. */
  lookupsPerClient: { limit: 30, seconds: 10 * 60 },
  /** Name searches per code: 2,000 a day. */
  lookupsPerCode: { limit: 2000, seconds: 24 * 60 * 60 },
} as const;

/** The honeypot: a form field people never see or reach. Anything in it means a bot filled the form. */
export const HONEYPOT_FIELD = "website";

/** A spam mark blocks that client on that code for this long (kudos_qr_submit() checks it). */
export const SPAM_BLOCK_HOURS = 24;

/** Rate events are kept this long, then the daily QR run deletes them. */
export const RATE_EVENT_KEEP_DAYS = 2;

export type RateKind = "lookup" | "submit";

export interface RateRule {
  bucket: string;
  limit: number;
  seconds: number;
}

/** The buckets one lookup or submit counts against: the client on this code, and the code. */
export function rateRules(kind: RateKind, codeId: string, clientHash: string): RateRule[] {
  const [client, code] = kind === "submit" ? [QR_LIMITS.submitsPerClient, QR_LIMITS.submitsPerCode] : [QR_LIMITS.lookupsPerClient, QR_LIMITS.lookupsPerCode];
  return [
    { bucket: `client:${codeId}:${clientHash}`, ...client },
    { bucket: `code:${codeId}`, ...code },
  ];
}
