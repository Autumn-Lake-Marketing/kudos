import { createHmac, timingSafeEqual } from "node:crypto";

/** Slack recommends rejecting requests more than five minutes old (replay protection). */
export const MAX_TIMESTAMP_SKEW_SECONDS = 60 * 5;

export type SlackVerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing_secret" | "missing_headers" | "stale_timestamp" | "bad_signature" };

export function computeSlackSignature(signingSecret: string, timestamp: string, rawBody: string): string {
  return `v0=${createHmac("sha256", signingSecret).update(`v0:${timestamp}:${rawBody}`).digest("hex")}`;
}

/**
 * Verifies Slack's `X-Slack-Signature` (HMAC-SHA256 of `v0:{timestamp}:{raw body}`) and that
 * `X-Slack-Request-Timestamp` is within the allowed window.
 * See https://api.slack.com/authentication/verifying-requests-from-slack
 */
export function verifySlackSignature(input: {
  signingSecret: string | undefined;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowSeconds?: number;
}): SlackVerifyResult {
  if (!input.signingSecret) return { ok: false, reason: "missing_secret" };
  if (!input.timestamp || !input.signature) return { ok: false, reason: "missing_headers" };
  if (!/^\d+$/.test(input.timestamp)) return { ok: false, reason: "stale_timestamp" };

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(input.timestamp)) > MAX_TIMESTAMP_SKEW_SECONDS) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const expected = Buffer.from(computeSlackSignature(input.signingSecret, input.timestamp, input.rawBody));
  const given = Buffer.from(input.signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}

/**
 * Reads the raw body once and verifies it. Route handlers must call this before parsing or
 * acting on anything in the request.
 */
export async function readVerifiedSlackRequest(
  request: Request,
): Promise<{ ok: true; rawBody: string } | { ok: false; response: Response }> {
  const rawBody = await request.text();
  const result = verifySlackSignature({
    signingSecret: process.env.SLACK_SIGNING_SECRET,
    timestamp: request.headers.get("x-slack-request-timestamp"),
    signature: request.headers.get("x-slack-signature"),
    rawBody,
  });
  if (!result.ok) {
    const status = result.reason === "missing_secret" ? 500 : 401;
    return { ok: false, response: new Response(`Unauthorized (${result.reason})`, { status }) };
  }
  return { ok: true, rawBody };
}
