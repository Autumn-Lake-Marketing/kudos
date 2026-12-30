import "server-only";
import { WebSlackClient } from "@/lib/slack/client";

/** How long sign-in waits for Slack's auth.test before giving up (the request fails). */
const AUTH_TEST_TIMEOUT_MS = 5_000;

let cached: { token: string; client: WebSlackClient } | null = null;

/**
 * Kudos' Slack workspace for sign-in: KUDOS_SLACK_TEAM_ID, else the bot's own (auth.test with
 * SLACK_BOT_TOKEN, asked once per server instance: the client keeps an answer and forgets a
 * failure). Null when neither is set up: the gate then refuses everyone. When Slack doesn't
 * answer (a timeout, a rate limit, an error) this throws: the request fails and nobody is signed
 * out by a blip. Set KUDOS_SLACK_TEAM_ID so sign-in never waits on Slack.
 */
export async function signInWorkspaceTeamId(): Promise<string | null> {
  const configured = process.env.KUDOS_SLACK_TEAM_ID?.trim();
  if (configured) return configured;
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  if (!token) return null;
  if (cached?.token !== token) {
    const timedFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(AUTH_TEST_TIMEOUT_MS) });
    cached = { token, client: new WebSlackClient(token, timedFetch) };
  }
  try {
    return await cached.client.getTeamId();
  } catch (error) {
    console.error("Sign-in couldn't check the Slack workspace (auth.test):", error instanceof Error ? error.name : typeof error);
    throw error;
  }
}
