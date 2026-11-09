import { describe, expect, it } from "vitest";
import { computeSlackSignature, MAX_TIMESTAMP_SKEW_SECONDS, verifySlackSignature } from "./verify";

const secret = "8f742231b10e8888abcd99yyyzzz85a5";
const now = 1_763_000_000;
const body = "token=xyz&team_id=T0FAKE&command=%2Fkudos&text=%3C%40U0FAKE1%3E+thanks";

function input(overrides: Partial<Parameters<typeof verifySlackSignature>[0]> = {}) {
  const timestamp = String(now);
  return {
    signingSecret: secret,
    timestamp,
    signature: computeSlackSignature(secret, timestamp, body),
    rawBody: body,
    nowSeconds: now,
    ...overrides,
  };
}

describe("verifySlackSignature", () => {
  it("matches Slack's documented example signature", () => {
    // Example from https://api.slack.com/authentication/verifying-requests-from-slack
    const docBody =
      "token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c";
    expect(computeSlackSignature(secret, "1531420618", docBody)).toBe(
      "v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503",
    );
  });

  it("accepts a valid signature", () => {
    expect(verifySlackSignature(input())).toEqual({ ok: true });
  });

  it("rejects a tampered body", () => {
    expect(verifySlackSignature(input({ rawBody: body.replace("thanks", "thanks+a+lot") }))).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a signature made with a different secret", () => {
    const signature = computeSlackSignature("some-other-secret", String(now), body);
    expect(verifySlackSignature(input({ signature }))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a malformed signature without throwing", () => {
    expect(verifySlackSignature(input({ signature: "v0=abc" }))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a stale timestamp, even with a valid signature for it", () => {
    const old = String(now - MAX_TIMESTAMP_SKEW_SECONDS - 1);
    const signature = computeSlackSignature(secret, old, body);
    expect(verifySlackSignature(input({ timestamp: old, signature }))).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("rejects a timestamp too far in the future", () => {
    const future = String(now + MAX_TIMESTAMP_SKEW_SECONDS + 1);
    const signature = computeSlackSignature(secret, future, body);
    expect(verifySlackSignature(input({ timestamp: future, signature }))).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });
  });

  it("accepts a timestamp right at the edge of the window", () => {
    const edge = String(now - MAX_TIMESTAMP_SKEW_SECONDS);
    const signature = computeSlackSignature(secret, edge, body);
    expect(verifySlackSignature(input({ timestamp: edge, signature }))).toEqual({ ok: true });
  });

  it("rejects a non-numeric timestamp", () => {
    expect(verifySlackSignature(input({ timestamp: "soon" }))).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("rejects missing headers and a missing secret", () => {
    expect(verifySlackSignature(input({ signature: null }))).toEqual({ ok: false, reason: "missing_headers" });
    expect(verifySlackSignature(input({ timestamp: null }))).toEqual({ ok: false, reason: "missing_headers" });
    expect(verifySlackSignature(input({ signingSecret: undefined }))).toEqual({ ok: false, reason: "missing_secret" });
  });
});
