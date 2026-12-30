import { computeSlackSignature } from "@/lib/slack/verify";

export const TEST_SIGNING_SECRET = "test-signing-secret-not-real";

/** Builds a request signed the way Slack signs it. */
export function signedSlackRequest(
  path: string,
  body: string,
  options: { contentType?: string; timestamp?: number; secret?: string; tamperBody?: string } = {},
): Request {
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const signature = computeSlackSignature(options.secret ?? TEST_SIGNING_SECRET, timestamp, body);
  return new Request(`https://kudos.example.com${path}`, {
    method: "POST",
    headers: {
      "content-type": options.contentType ?? "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
    body: options.tamperBody ?? body,
  });
}
