/**
 * Requests as Slack sends them: form-encoded `payload`, signed with the run's signing secret
 * (computeSlackSignature(), the same HMAC the app checks) and a fresh timestamp.
 */
import type { APIRequestContext, APIResponse } from "@playwright/test";
import { computeSlackSignature } from "../src/lib/slack/verify";
import { E2E_TEAM_ID, TEST_USERS, type TestUserKey } from "./constants";

function signingSecret(): string {
  const secret = process.env.E2E_SLACK_SIGNING_SECRET;
  if (!secret) throw new Error("E2E_SLACK_SIGNING_SECRET is not set (playwright.config.ts makes one per run).");
  return secret;
}

/** POSTs a signed Slack interaction (`payload=<json>`) to /api/slack/interactions. */
export async function postSignedInteraction(request: APIRequestContext, payload: unknown): Promise<APIResponse> {
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const timestamp = String(Math.floor(Date.now() / 1000));
  return request.post("/api/slack/interactions", {
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": computeSlackSignature(signingSecret(), timestamp, body),
    },
    data: body,
  });
}

/**
 * The Give kudos form (callback `kudos_modal`) submitted by `giver`: recipients, message and points
 * for each person, as Slack sends a view_submission. The same `viewId` is the same form (Slack
 * resends it after a timeout).
 */
export function kudosFormSubmission(input: { giver: TestUserKey; recipients: TestUserKey[]; message: string; points: number; viewId: string }) {
  const giver = TEST_USERS[input.giver];
  return {
    type: "view_submission",
    team: { id: E2E_TEAM_ID },
    user: { id: giver.slackUserId, team_id: E2E_TEAM_ID },
    view: {
      id: input.viewId,
      team_id: E2E_TEAM_ID,
      callback_id: "kudos_modal",
      private_metadata: JSON.stringify({ source: "modal" }),
      hash: `${input.viewId}-hash`,
      state: {
        values: {
          recipients: { value: { type: "multi_users_select", selected_users: input.recipients.map((r) => TEST_USERS[r].slackUserId) } },
          message: { value: { type: "plain_text_input", value: input.message } },
          points: { value: { type: "external_select", selected_option: { text: { type: "plain_text", text: `${input.points} points` }, value: String(input.points) } } },
        },
      },
    },
  };
}

/** A slash command (`/kudos-prizes`, `/kudos-balance`, …) typed by `who`, signed as Slack sends it. */
export async function postSignedCommand(request: APIRequestContext, who: TestUserKey, command: string, text = ""): Promise<APIResponse> {
  const user = TEST_USERS[who];
  const body = new URLSearchParams({
    team_id: E2E_TEAM_ID,
    user_id: user.slackUserId,
    user_name: user.email.split("@")[0]!,
    channel_id: "CE2EANYWHERE",
    command,
    text,
    trigger_id: `e2e.${Date.now()}`,
    response_url: "https://hooks.slack.com/commands/TE2E00000/1/e2e",
  }).toString();
  const timestamp = String(Math.floor(Date.now() / 1000));
  return request.post("/api/slack/commands", {
    headers: { "content-type": "application/x-www-form-urlencoded", "x-slack-request-timestamp": timestamp, "x-slack-signature": computeSlackSignature(signingSecret(), timestamp, body) },
    data: body,
  });
}
