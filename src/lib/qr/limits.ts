/**
 * Rate limits for the public QR routes (pure; kudos_qr_take() counts them in the database). Every
 * limit is a named constant here. A lookup is one name search in the picker; a submit is one send
 * of the form. A client (a visitor's address, by its /64 for IPv6; a signed-in teammate on an
 * internal code) is counted once its form token is good; the code's own daily budget only once
 * the form token, the spam block and Turnstile have passed, so requests that never loaded the page
 * or solved the captcha can't use it up for everyone else.
 */

export const QR_LIMITS = {
  /** Sends per client per code: 5 an hour. */
  submitsPerClient: { limit: 5, seconds: 60 * 60 },
  /** Sends per code: 100 a day. */
  submitsPerCode: { limit: 100, seconds: 24 * 60 * 60 },
  /** Name searches per client per code: 30 in 10 minutes… */
  lookupsPerClient: { limit: 30, seconds: 10 * 60 },
  /** …and 300 a day, so one client can't use up the code's day. */
  lookupsPerClientPerDay: { limit: 300, seconds: 24 * 60 * 60 },
  /** Name searches per code: 2,000 a day. */
  lookupsPerCode: { limit: 2000, seconds: 24 * 60 * 60 },
} as const;

/** The honeypot: a form field people never see or reach (a name no browser or password manager fills). Anything in it means a bot filled the form. */
export const HONEYPOT_FIELD = "kudos_hp";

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

/** What one lookup or submit counts against for this client on this code. */
export function clientRules(kind: RateKind, codeId: string, clientHash: string): RateRule[] {
  if (kind === "submit") return [{ bucket: `client:${codeId}:${clientHash}`, ...QR_LIMITS.submitsPerClient }];
  return [
    { bucket: `client:${codeId}:${clientHash}`, ...QR_LIMITS.lookupsPerClient },
    { bucket: `client-day:${codeId}:${clientHash}`, ...QR_LIMITS.lookupsPerClientPerDay },
  ];
}

/** What it counts against for the code as a whole (taken only after the client's checks passed). */
export function codeRules(kind: RateKind, codeId: string): RateRule[] {
  return [{ bucket: `code:${codeId}`, ...(kind === "submit" ? QR_LIMITS.submitsPerCode : QR_LIMITS.lookupsPerCode) }];
}
