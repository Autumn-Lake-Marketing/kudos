/**
 * A fake Slack Web API for the e2e run (`npx tsx e2e/fake-slack.ts`, started by playwright.config.ts).
 * The app talks to it instead of slack.com only in test mode (KUDOS_TEST_SLACK_API_URL; see
 * src/lib/test-mode.ts), so a test run never reaches a real workspace. It answers like Slack for the
 * methods Kudos calls and remembers each call (method and arguments, never the token) so a test can
 * check what would have been posted: GET /__calls lists them, POST /__reset forgets them. Replies
 * POST /__fail {channel} makes the next message to that channel fail, as when Slack refuses one. Replies
 * to a response_url arrive as POST /api/response_url (the URL they were meant for in the body).
 */
import { createServer, type IncomingMessage } from "node:http";
import { E2E_TEAM_ID, SLACK_PORT, TEST_USERS } from "./constants";

export interface FakeSlackCall {
  method: string;
  args: Record<string, unknown>;
}

const calls: FakeSlackCall[] = [];
/** Channels whose next message is refused. */
const failing = new Set<string>();
let sequence = 0;

const nextTs = () => `1800000000.${String((sequence += 1)).padStart(6, "0")}`;

async function readArgs(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks).toString("utf8");
  if (!body) return {};
  if ((request.headers["content-type"] ?? "").includes("application/json")) {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(body));
}

const profile = (slackUserId: string) => {
  const user = Object.values(TEST_USERS).find((u) => u.slackUserId === slackUserId);
  if (!user) return null;
  return {
    id: user.slackUserId,
    team_id: E2E_TEAM_ID,
    name: user.email.split("@")[0],
    real_name: user.name,
    deleted: false,
    is_bot: false,
    is_restricted: false,
    is_ultra_restricted: false,
    profile: { email: user.email, real_name: user.name, display_name: user.name, title: "E2E test teammate" },
  };
};

function answer(method: string, args: Record<string, unknown>): Record<string, unknown> {
  const channel = typeof args.channel === "string" ? args.channel : "CE2EUNKNOWN";
  switch (method) {
    case "auth.test":
      return { ok: true, team_id: E2E_TEAM_ID, team: "E2E Workspace", user_id: "UE2EBOT", bot_id: "BE2EBOT", url: "https://e2e.example.com/" };
    case "chat.postMessage":
      // A DM to a user id lands in a direct-message channel, as on Slack.
      return { ok: true, channel: channel.startsWith("U") ? `D${channel.slice(1)}` : channel, ts: nextTs() };
    case "chat.update":
    case "chat.delete":
      return { ok: true, channel, ts: args.ts ?? nextTs() };
    case "chat.getPermalink":
      return { ok: true, channel, permalink: `https://e2e.example.com/archives/${channel}/p${String(args.message_ts ?? "").replace(".", "")}` };
    case "views.open":
    case "views.update":
    case "views.publish":
      return { ok: true, view: { id: `VE2E${(sequence += 1)}`, hash: `hash-${sequence}` } };
    case "users.info": {
      const user = profile(String(args.user ?? ""));
      return user ? { ok: true, user } : { ok: false, error: "user_not_found" };
    }
    case "users.list":
      return { ok: true, members: Object.values(TEST_USERS).map((u) => profile(u.slackUserId)), response_metadata: { next_cursor: "" } };
    case "conversations.list":
      return { ok: true, channels: [{ id: "CE2EKUDOS", name: "kudos" }], response_metadata: { next_cursor: "" } };
    default:
      return { ok: true };
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(body));
  };
  if (request.method === "GET" && url.pathname === "/__health") return send(200, { ok: true });
  if (request.method === "GET" && url.pathname === "/__calls") return send(200, calls);
  if (request.method === "POST" && url.pathname === "/__reset") {
    calls.length = 0;
    failing.clear();
    return send(200, { ok: true });
  }
  if (request.method === "POST" && url.pathname === "/__fail") {
    failing.add(String((await readArgs(request)).channel));
    return send(200, { ok: true });
  }
  const match = /^\/api\/([a-zA-Z._]+)$/.exec(url.pathname);
  if (request.method !== "POST" || !match) return send(404, { ok: false, error: "unknown_method" });
  const method = match[1]!;
  const args = await readArgs(request);
  // A refused message isn't one that was posted.
  if (method === "chat.postMessage" && failing.delete(String(args.channel))) return send(200, { ok: false, error: "channel_not_found" });
  calls.push({ method, args });
  return send(200, answer(method, args));
});

server.listen(SLACK_PORT, "127.0.0.1", () => {
  console.log(`Fake Slack API on http://127.0.0.1:${SLACK_PORT}/api`);
});
