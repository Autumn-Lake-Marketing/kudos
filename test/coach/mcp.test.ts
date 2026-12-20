import { beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_LIMITS, MAX_PENDING_DRAFTS_PER_BOT } from "@/lib/coach/limits";
import { handleMcpPost, LATEST_PROTOCOL_VERSION, methodNotAllowed, negotiateVersion, SUPPORTED_PROTOCOL_VERSIONS, type McpDeps } from "@/lib/coach/mcp";
import { bearerToken, hashToken, newBotToken, sameHash, tokenDisplayPrefix } from "@/lib/coach/tokens";
import { COACH_TOOLS } from "@/lib/coach/tools";
import { MemoryStore } from "@/lib/data/memory-store";
import type { BotScope } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

// /api/mcp (src/lib/coach/mcp.ts): auth, scopes, rate limits, the call log, the protocol, the
// read tools' output and the draft tools (drafts only).

const NOW = new Date("2026-12-16T10:00:00Z");
const SITE = "https://kudos.example.com";
const ADMIN = "avi.admin@example.com";
const DOLLARS = /\$|\bUSD\b|dollar/i;

let store: MemoryStore;
let slack: FakeSlackClient;
let counter = 0;
/** The GIF link check's HEAD requests (always mocked): image/gif unless a test says otherwise. */
let gifFetch: ReturnType<typeof vi.fn>;
const GIF = "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif";

/** A fake token for this test (crypto random, like the real ones), saved as a hash only. */
async function makeToken(scopes: BotScope[] = ["read", "draft"], name = "Kudos Coach") {
  const t = newBotToken();
  const saved = await store.createBotToken({ name, prefix: t.prefix, hash: t.hash, scopes, actor: ADMIN });
  return { token: t.token, id: saved.id };
}

function deps(over: Partial<McpDeps> = {}): McpDeps {
  return { store, now: () => store.now(), timeZone: "Asia/Hebron", siteOrigin: SITE, fetchImpl: gifFetch as unknown as typeof fetch, ...over };
}

function post(body: unknown, token: string | null, headers: Record<string, string> = {}) {
  return new Request(`${SITE}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function rpc(token: string | null, method: string, params?: unknown, headers: Record<string, string> = {}) {
  counter += 1;
  const res = await handleMcpPost(post({ jsonrpc: "2.0", id: counter, method, ...(params === undefined ? {} : { params }) }, token, headers), deps());
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON-RPC answers are read loosely here
  return { res, status: res.status, text, json: text ? (JSON.parse(text) as Record<string, any>) : null };
}

async function call(token: string, name: string, args?: unknown) {
  const r = await rpc(token, "tools/call", { name, ...(args === undefined ? {} : { arguments: args }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tool output is read loosely here
  return { ...r, result: r.json?.result as { isError: boolean; content: { type: string; text: string }[]; structuredContent?: Record<string, any> } };
}

/** Everything that would show a draft did more than insert a row. */
function sideEffects() {
  return JSON.stringify({
    ledger: store.ledger.length,
    kudos: store.kudos.length,
    grants: store.awardGrants.length,
    awards: store.awards.map((a) => [a.id, a.active, a.budgetCount]),
    challenges: store.challenges.length,
    settings: store.settings,
    giving: [...store.giving.entries()],
    posted: slack.posted.length,
    updated: slack.updatedMessages.length,
    views: slack.openedViews.length,
  });
}

beforeEach(() => {
  store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
  store.now = () => NOW;
  slack = new FakeSlackClient();
  counter = 0;
  gifFetch = vi.fn(async () => new Response(null, { status: 200, headers: { "content-type": "image/gif" } }));
});

describe("tokens", () => {
  it("a token is kudos_coach_ + 43 base64url characters (32 random bytes); only its SHA-256 is stored", async () => {
    const a = newBotToken();
    const b = newBotToken();
    expect(a.token).toMatch(/^kudos_coach_[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.prefix).toBe(tokenDisplayPrefix(a.token));
    expect(a.prefix).toHaveLength("kudos_coach_".length + 6);
    const { token } = await makeToken();
    const saved = JSON.stringify([...(await store.listBotTokens()), store.botTokens]);
    expect(saved).not.toContain(token);
    expect(saved).not.toContain(token.slice("kudos_coach_".length + 6));
    expect(saved).toContain(hashToken(token));
  });

  it("bearer header parsing: only Bearer + a token's shape; hashes compare in constant time", () => {
    const { token } = newBotToken();
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    expect(bearerToken(`bearer ${token}`)).toBe(token);
    for (const h of [null, "", token, `Basic ${token}`, `Bearer ${token}x`, `Bearer ${token} extra`, "Bearer kudos_coach_short", `Bearer sk_live_${"a".repeat(43)}`]) expect(bearerToken(h), String(h)).toBeNull();
    const h = hashToken(token);
    expect(sameHash(h, h)).toBe(true);
    expect(sameHash(h, hashToken(`${token}x`))).toBe(false);
    expect(sameHash(h, "short")).toBe(false);
  });
});

describe("auth: 401 with no detail, logged without the token", () => {
  it("missing, malformed, unknown and revoked tokens", async () => {
    const { token, id } = await makeToken();
    const unknown = newBotToken().token;
    for (const t of [null, "nope", unknown]) {
      const r = await rpc(t, "tools/list");
      expect(r.status, String(t)).toBe(401);
      expect(r.res.headers.get("www-authenticate")).toBe('Bearer realm="kudos"');
      expect(r.json).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } });
    }
    await store.revokeBotToken(id, ADMIN);
    const revoked = await rpc(token, "tools/list");
    expect(revoked.status).toBe(401);
    expect(revoked.json!.error.message).toBe("Unauthorized");
    const log = await store.listBotCalls();
    expect(log.map((c) => c.outcome)).toEqual(["unauthorized", "unauthorized", "unauthorized", "unauthorized"]);
    expect(log.filter((c) => c.tokenId === id)).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain(token);
    expect(JSON.stringify(log)).not.toContain(unknown);
  });

  it("a token whose stored hash doesn't match (a store that answers wrongly) is refused", async () => {
    const { token } = await makeToken();
    const wrong = { ...store, authenticateBot: async () => ({ id: "x", name: "x", scopes: ["read" as const], tokenHash: "0".repeat(64), revoked: false }) };
    const res = await handleMcpPost(post({ jsonrpc: "2.0", id: 1, method: "ping" }, token), deps({ store: Object.assign(Object.create(store), wrong) }));
    expect(res.status).toBe(401);
  });

  it("an Origin header that isn't the site's is refused (403); the site's own is fine; none is fine", async () => {
    const { token } = await makeToken();
    expect((await rpc(token, "ping", undefined, { origin: "https://evil.example.com" })).status).toBe(403);
    expect((await rpc(token, "ping", undefined, { origin: SITE })).status).toBe(200);
    expect((await rpc(token, "ping")).status).toBe(200);
  });
});

describe("rate limit: 429 past the limit, logged", () => {
  it(`${BOT_LIMITS.perMinute} calls a minute per token`, async () => {
    const { token } = await makeToken();
    const other = await makeToken(["read"], "Other bot");
    for (let i = 0; i < BOT_LIMITS.perMinute; i++) expect((await rpc(token, "ping")).status).toBe(200);
    const over = await rpc(token, "ping");
    expect(over.status).toBe(429);
    expect(over.res.headers.get("retry-after")).toBe("60");
    expect(over.json!.error.message).toMatch(/at most 60 a minute/);
    // Another token isn't affected.
    expect((await rpc(other.token, "ping")).status).toBe(200);
    expect((await store.listBotCalls()).filter((c) => c.outcome === "rate_limited")).toHaveLength(1);
    // A minute later it works again.
    store.now = () => new Date(NOW.getTime() + 61_000);
    expect((await rpc(token, "ping")).status).toBe(200);
  });

  it(`${BOT_LIMITS.perDay.toLocaleString("en-US")} calls a day per token`, async () => {
    const { token, id } = await makeToken();
    for (let i = 0; i < BOT_LIMITS.perDay; i++) store.botRateEvents.push({ tokenId: id, at: new Date(NOW.getTime() - 3_600_000) });
    const over = await rpc(token, "ping");
    expect(over.status).toBe(429);
    expect(over.res.headers.get("retry-after")).toBe("3600");
  });
});

describe("the protocol", () => {
  it("initialize: negotiates the version (the client's if supported, else the latest), offers tools only, no session id", async () => {
    const { token } = await makeToken();
    const r = await rpc(token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "coach", version: "1" } });
    expect(r.status).toBe(200);
    expect(r.res.headers.get("content-type")).toBe("application/json");
    expect(r.res.headers.get("mcp-session-id")).toBeNull();
    expect(r.json).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "kudos-coach", title: "Kudos", version: "1.0.0" } },
    });
    expect((await rpc(token, "initialize", { protocolVersion: "1999-01-01" })).json!.result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    expect(LATEST_PROTOCOL_VERSION).toBe("2025-11-25");
    expect(negotiateVersion("2024-11-05")).toBe("2024-11-05");
    expect(SUPPORTED_PROTOCOL_VERSIONS).toContain("2025-03-26");
  });

  it("ping, notifications (202, no body), unknown methods, bad JSON, batches, a bad protocol version header", async () => {
    const { token } = await makeToken();
    expect((await rpc(token, "ping")).json).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    const note = await handleMcpPost(post({ jsonrpc: "2.0", method: "notifications/initialized" }, token), deps());
    expect(note.status).toBe(202);
    expect(await note.text()).toBe("");
    expect((await rpc(token, "resources/list")).json!.error).toEqual({ code: -32601, message: "Method not found" });
    const bad = await handleMcpPost(post("{not json", token), deps());
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32700);
    const batch = await handleMcpPost(post([{ jsonrpc: "2.0", id: 1, method: "ping" }], token), deps());
    expect(batch.status).toBe(400);
    const v = await rpc(token, "ping", undefined, { "mcp-protocol-version": "1999-01-01" });
    expect(v.status).toBe(400);
    expect((await rpc(token, "ping", undefined, { "mcp-protocol-version": "2025-11-25" })).status).toBe(200);
    expect((await handleMcpPost(post({ jsonrpc: "1.0", id: 1, method: "ping" }, token), deps())).status).toBe(400);
  });

  it("a body over 64 KB is refused (413)", async () => {
    const { token } = await makeToken();
    const res = await handleMcpPost(post({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: "x".repeat(70_000) } }, token), deps());
    expect(res.status).toBe(413);
  });

  it("GET and DELETE are 405 (no stream, no sessions)", async () => {
    const res = methodNotAllowed();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
    const route = await import("@/app/api/mcp/route");
    expect(route.GET().status).toBe(405);
    expect(route.DELETE().status).toBe(405);
  });

  it("tools/list: the seven tools (five read, two draft; no GIF read tool) with their schemas, scopes and hints", async () => {
    const { token } = await makeToken(["read"]);
    const tools = (await rpc(token, "tools/list")).json!.result.tools as { name: string; description: string; inputSchema: { type: string }; annotations: { readOnlyHint: boolean } }[];
    expect(tools.map((t) => t.name)).toEqual([
      "kudos_recent_activity",
      "kudos_quiet_people",
      "kudos_quiet_teams",
      "kudos_point_budget",
      "kudos_upcoming_dates",
      "kudos_draft_announcement",
      "kudos_draft_proposal",
    ]);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.annotations.readOnlyHint, t.name).toBe(!t.name.startsWith("kudos_draft_"));
    }
    expect(tools.find((t) => t.name === "kudos_draft_proposal")!.description).toMatch(/Needs the draft scope/);
    // No GIF search or curated GIFs: only the announcement draft takes a gif_url.
    expect(tools.map((t) => t.name).filter((n) => /gif/i.test(n))).toEqual([]);
    const props = (name: string) => Object.keys((tools.find((t) => t.name === name)!.inputSchema as unknown as { properties: Record<string, unknown> }).properties);
    expect(props("kudos_draft_announcement")).toContain("gif_url");
    for (const t of tools.filter((x) => x.name !== "kudos_draft_announcement")) expect(props(t.name).filter((k) => /gif/i.test(k)), t.name).toEqual([]);
  });
});

describe("every call is logged", () => {
  it("tool, outcome, an argument summary without text, a duration; nothing else", async () => {
    const { token, id } = await makeToken();
    await rpc(token, "initialize", { protocolVersion: "2025-11-25" });
    await call(token, "kudos_recent_activity", { days: 7 });
    await call(token, "kudos_draft_announcement", { body: "A secret plan for Friday", idempotency_key: "log-check-0001" });
    await call(token, "kudos_quiet_people", { days: 0 });
    await call(token, "no_such_tool");
    await call(token, "kudos_draft_proposal", { kind: "giveaway", title: "thanks", body: "good_work", rationale: "secret_word" });
    await call(token, "kudos_draft_proposal", { kind: "lottery", title: "x", body: "y", secret_key_name: "secret_value" });
    await rpc(token, "my/secret_method_name");
    await handleMcpPost(post({ jsonrpc: "2.0", method: "notifications/my_secret_note" }, token), deps());
    const log = (await store.listBotCalls()).reverse();
    expect(log.map((c) => [c.tool, c.outcome])).toEqual([
      ["initialize", "ok"],
      ["kudos_recent_activity", "ok"],
      ["kudos_draft_announcement", "ok"],
      ["kudos_quiet_people", "error"],
      ["tools/call", "error"],
      ["kudos_draft_proposal", "ok"],
      ["kudos_draft_proposal", "error"],
      ["unknown method", "error"],
      ["notification", "ok"],
    ]);
    for (const c of log) expect(c.tokenId).toBe(id);
    expect(log[1]!.summary).toBe("days=7");
    expect(log[2]!.summary).toBe("body=24 chars; idempotency_key=14 chars");
    expect(JSON.stringify(log)).not.toContain("secret plan");
    // Only `kind` is written as it is; every other string (even a short word) is a length.
    expect(log[5]!.summary).toBe("kind=giveaway; title=6 chars; body=9 chars; rationale=11 chars");
    // A kind that isn't one of the schema's values, and an argument the schema doesn't have, leave no text.
    expect(log[6]!.summary).toBe("kind=7 chars; title=1 chars; body=1 chars; 1 unknown");
    expect(JSON.stringify(log)).not.toMatch(/thanks|good_work|secret_word|secret_method|secret_note|lottery|secret_key_name|secret_value/);
  });
});

describe("scopes", () => {
  it("a read-only token can't draft (a tool error, logged as denied); a draft-only token can't read", async () => {
    const reader = await makeToken(["read"]);
    const r = await call(reader.token, "kudos_draft_announcement", { body: "Hi" });
    expect(r.status).toBe(200);
    expect(r.result).toEqual({ isError: true, content: [{ type: "text", text: "This bot's token doesn't have the draft scope." }] });
    expect(store.coachDrafts).toHaveLength(0);
    const drafter = await makeToken(["draft"], "Drafter");
    expect((await call(drafter.token, "kudos_recent_activity")).result.isError).toBe(true);
    expect((await call(drafter.token, "kudos_draft_announcement", { body: "Hi" })).result.isError).toBe(false);
    expect((await store.listBotCalls()).filter((c) => c.outcome === "denied").map((c) => c.tool).sort()).toEqual(["kudos_draft_announcement", "kudos_recent_activity"]);
  });
});

describe("argument checks", () => {
  it("unknown arguments, wrong types, out-of-range numbers are tool errors with plain words", async () => {
    const { token } = await makeToken();
    const err = async (name: string, args: unknown) => {
      const r = await call(token, name, args);
      expect(r.result.isError, JSON.stringify(args)).toBe(true);
      return r.result.content[0]!.text;
    };
    expect(await err("kudos_recent_activity", { days: 91 })).toBe("days must be from 1 to 90");
    expect(await err("kudos_recent_activity", { days: "7" })).toBe("days must be a whole number");
    expect(await err("kudos_recent_activity", { limit: 51 })).toBe("limit must be from 1 to 50");
    expect(await err("kudos_recent_activity", { surprise: 1 })).toBe("Unknown argument: surprise");
    expect(await err("kudos_recent_activity", [1])).toBe("Arguments must be an object");
    expect(await err("kudos_point_budget", { group_id: "not an id!" })).toBe("group_id must be an id");
    expect(await err("kudos_point_budget", { group_id: "97200000-0000-4000-8000-999999999999" })).toBe("No group with that id.");
    expect(await err("kudos_draft_proposal", { kind: "lottery", title: "x", body: "y" })).toMatch(/kind must be one of/);
    expect(await err("kudos_draft_proposal", { kind: "giveaway", body: "y" })).toBe("title is required");
    expect(await err("kudos_draft_proposal", { kind: "giveaway", title: "x", body: "y", suggested_points: 0 })).toBe("suggested_points must be from 1 to 100000");
    expect(await err("kudos_draft_proposal", { kind: "giveaway", title: "x", body: "y", suggested_points: 1.5 })).toBe("suggested_points must be a whole number");
    expect(await err("kudos_draft_announcement", { body: "x".repeat(2001) })).toMatch(/body must be 1 to 2000 characters/);
    expect(await err("kudos_draft_announcement", { body: "   " })).toBe("Write the text");
    expect(await err("kudos_draft_announcement", { body: "Hi", idempotency_key: "short" })).toMatch(/idempotency_key must be 8 to 100/);
    expect(await err("kudos_draft_announcement", { body: "Hi", proposed_date: "2026-02-30" })).toBe("proposed_date isn't a real date");
    expect(await err("kudos_draft_announcement", { body: "Hi", proposed_date: "2026-12-15" })).toBe("proposed_date must be from today to a year ahead");
    expect(await err("kudos_draft_announcement", { body: "Hi", audience_person_ids: Array.from({ length: 51 }, () => "97000000-0000-4000-8000-000000000001") })).toMatch(/at most 50 items/);
    expect(await err("kudos_draft_announcement", { body: "Hi", audience_person_ids: ["97000000-0000-4000-8000-999999999999"] })).toBe("Someone in the audience isn't an active teammate");
    // gif_url: on an announcement only, checked (the HEAD request only for a link that passes the rules).
    expect(await err("kudos_draft_announcement", { body: "Hi", gif: GIF })).toBe("Unknown argument: gif");
    expect(await err("kudos_draft_proposal", { kind: "giveaway", title: "x", body: "y", gif_url: GIF })).toBe("Unknown argument: gif_url");
    expect(await err("kudos_draft_announcement", { body: "Hi", gif_url: "http://media.giphy.com/media/a/giphy.gif" })).toMatch(/^gif_url must be an https link to a GIF on media\.giphy\.com/);
    expect(await err("kudos_draft_announcement", { body: "Hi", gif_url: "https://evil.example.com/a.gif" })).toMatch(/^gif_url must be/);
    expect(await err("kudos_draft_announcement", { body: "Hi", gif_url: `https://media.giphy.com/${"a".repeat(2048)}` })).toMatch(/gif_url must be 0 to 2048 characters/);
    expect(gifFetch).not.toHaveBeenCalled();
    gifFetch.mockResolvedValueOnce(new Response(null, { status: 200, headers: { "content-type": "text/html" } }));
    expect(await err("kudos_draft_announcement", { body: "Hi", gif_url: GIF })).toBe("gif_url link isn't a GIF or WebP image");
    gifFetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await err("kudos_draft_announcement", { body: "Hi", gif_url: GIF })).toMatch(/Couldn't load the GIF/);
    // Text that grows past Slack's limit once escaped (2,000 emoji = 4,000 UTF-16 units) is refused, not cut.
    expect(await err("kudos_draft_announcement", { body: "🎉".repeat(2000) })).toBe("That text is too long once it's formatted for Slack. Please shorten it");
    expect(await err("kudos_draft_proposal", { kind: "giveaway", title: "x", body: "y", award_id: "97000000-0000-4000-8000-999999999999" })).toBe("award_id is only for a spot_award proposal");
    expect(await err("kudos_draft_proposal", { kind: "spot_award", title: "x", body: "y", award_id: "97000000-0000-4000-8000-999999999999" })).toBe("award_id isn't an active spot award");
    // An unknown tool is a protocol error.
    expect((await call(token, "kudos_give_points", { amount: 100 })).json!.error).toEqual({ code: -32602, message: "Unknown tool" });
    expect(store.coachDrafts).toHaveLength(0);
    // A proposal is never posted: its text only has the 2,000-character limit.
    expect((await call(token, "kudos_draft_proposal", { kind: "giveaway", title: "Raffle", body: "&".repeat(1500) })).result.isError).toBe(false);
  });
});

describe("read tools", () => {
  /** Every read tool's output, for the checks that apply to all of them. */
  async function everything(token: string) {
    const out: Record<string, unknown> = {};
    for (const t of COACH_TOOLS.filter((x) => x.scope === "read")) {
      const r = await call(token, t.name, t.name === "kudos_upcoming_dates" ? { days: 366 } : t.name === "kudos_recent_activity" ? { days: 90, limit: 50 } : t.name.startsWith("kudos_quiet") ? { days: 90 } : {});
      expect(r.result.isError, t.name).toBe(false);
      expect(JSON.parse(r.result.content[0]!.text)).toEqual(r.result.structuredContent);
      out[t.name] = r.result.structuredContent;
    }
    return out;
  }

  it("points only: no $, no dollars, no costs, no emails, no Slack ids, no gift codes anywhere in any tool's output", async () => {
    const { token } = await makeToken(["read"]);
    store.settings.dollarsPerPoint = 0.1;
    const text = JSON.stringify(await everything(token));
    expect(text).not.toMatch(DOLLARS);
    expect(text).not.toMatch(/@example\.com/);
    expect(text).not.toMatch(/\bU[0-9A-Z]{8,}\b/);
    expect(text).not.toMatch(/cost|price|cents|code/i);
  });

  it("kudos_recent_activity: totals, by type and group, top givers and receivers, recent kudos (newest first, plain text)", async () => {
    const { token } = await makeToken(["read"]);
    const group = await store.saveGroup(null, { name: "Design", memberIds: store.people.slice(0, 3).map((p) => p.id) });
    // An older kudos that only has its message template: counted under the type that replaced it.
    const legacy = store.kudosTypes.find((t) => t.legacyValueId)!;
    const old = store.kudos.find((k) => k.createdAt >= new Date("2026-12-12T00:00:00Z"))!;
    Object.assign(old, { typeId: null, templateId: legacy.legacyValueId, createdAt: new Date("2026-12-16T09:59:00Z") });
    const r = (await call(token, "kudos_recent_activity", { days: 7, limit: 5 })).result.structuredContent!;
    expect(r.recent[0]).toMatchObject({ kudos_id: old.id, type: legacy.title });
    expect(r.by_type.find((t: { type: string }) => t.type === legacy.title).count).toBeGreaterThanOrEqual(1);
    expect(r.window).toEqual({ from: "2026-12-10", to: "2026-12-16", days: 7, time_zone: "Asia/Hebron" });
    const inWindow = store.kudos.filter((k) => k.createdAt >= new Date("2026-12-09T22:00:00Z"));
    expect(r.totals.kudos).toBe(inWindow.length);
    expect(r.totals.givers).toBe(new Set(inWindow.map((k) => k.giverId)).size);
    expect(typeof r.totals.points_given).toBe("number");
    expect(r.by_type.reduce((n: number, t: { count: number }) => n + t.count, 0)).toBe(inWindow.length);
    expect(r.by_group.map((g: { group_id: string }) => g.group_id)).toContain(group);
    expect(r.top_givers.length).toBeLessThanOrEqual(10);
    expect(r.recent).toHaveLength(Math.min(5, inWindow.length));
    expect(Object.keys(r.recent[0])).toEqual(["kudos_id", "date", "giver", "receivers", "type", "message"]);
    expect(r.recent[0].giver).toEqual({ person_id: expect.any(String), name: expect.any(String) });
    const dates = r.recent.map((k: { date: string }) => k.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    // Points off: no points numbers at all.
    store.settings.pointsEnabled = false;
    const off = (await call(token, "kudos_recent_activity")).result.structuredContent!;
    expect(off.points_enabled).toBe(false);
    expect(off.totals).not.toHaveProperty("points_given");
  });

  it("kudos_quiet_people / kudos_quiet_teams: counted teammates and groups with nothing in N days, with their last kudos day", async () => {
    const { token } = await makeToken(["read"]);
    const [a, b, c] = store.people.filter((p) => p.isActive && !p.isBot && !p.isGuest);
    // a and b have only old kudos; c has none at all; a guest and someone who left never show.
    store.kudos = store.kudos.filter((k) => ![a!.id, b!.id, c!.id].includes(k.giverId) && !k.recipientIds.some((r) => [a!.id, b!.id, c!.id].includes(r)));
    store.kudos.push({ id: "old-1", giverId: a!.id, recipientIds: [b!.id], templateId: null, message: "Thanks", source: "modal", contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date("2026-11-01T10:00:00Z") });
    store.people.push({ ...a!, id: "guest-1", displayName: "Guest Person", realName: null, isGuest: true }, { ...a!, id: "gone-1", displayName: "Gone Person", realName: null, isActive: false });
    const quiet = (await call(token, "kudos_quiet_people", { days: 14 })).result.structuredContent!;
    const byId = new Map<string, { last_kudos_on: string | null; name: string }>(quiet.quiet_people.map((p: { person_id: string }) => [p.person_id, p]));
    expect(byId.get(a!.id)!.last_kudos_on).toBe("2026-11-01");
    expect(byId.get(b!.id)!.last_kudos_on).toBe("2026-11-01");
    expect(byId.get(c!.id)!.last_kudos_on).toBeNull();
    expect(byId.has("guest-1")).toBe(false);
    expect(byId.has("gone-1")).toBe(false);
    expect(quiet.quiet_people[0].last_kudos_on).toBeNull();
    // Teams: a group of only quiet people is quiet; a group with someone active isn't.
    const active = store.kudos.find((k) => k.createdAt > new Date("2026-12-10T00:00:00Z"))!;
    const quietGroup = await store.saveGroup(null, { name: "Quiet crew", memberIds: [a!.id, c!.id] });
    const busyGroup = await store.saveGroup(null, { name: "Busy crew", memberIds: [a!.id, active.giverId] });
    const teams = (await call(token, "kudos_quiet_teams", { days: 14 })).result.structuredContent!;
    expect(teams.quiet_teams).toEqual([{ group_id: quietGroup, group: "Quiet crew", members: 2, last_kudos_on: "2026-11-01" }]);
    expect(teams.quiet_teams.map((g: { group_id: string }) => g.group_id)).not.toContain(busyGroup);
  });

  it("kudos_point_budget: allowance / used / left per person and in total, unlimited super admins, award budgets; nothing with points off", async () => {
    const { token } = await makeToken(["read"]);
    const people = store.people.filter((p) => p.isActive && !p.isBot && !p.isGuest);
    store.giving.set(people[0]!.id, { personId: people[0]!.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "super_admin" });
    store.giving.set(people[1]!.id, { personId: people[1]!.id, canGive: false, allowance: null, resetPeriod: null, manualResetAt: null });
    const awardId = await store.saveAward(null, { name: "Star", emoji: ":star:", description: "", points: 50, budgetCount: 3, period: "monthly", active: true, giverIds: [people[2]!.id], actor: ADMIN });
    await store.giveAward({ awardId, giverId: people[2]!.id, recipientId: people[3]!.id, message: "Great", requestKey: "budget-grant-0001", timeZone: "Asia/Hebron" });
    const r = (await call(token, "kudos_point_budget")).result.structuredContent!;
    expect(r.points_enabled).toBe(true);
    const row = (id: string) => r.people.find((p: { person_id: string }) => p.person_id === id);
    expect(row(people[0]!.id)).toMatchObject({ can_give: true, unlimited: true, allowance: null, used: null, left: null });
    expect(row(people[1]!.id)).toMatchObject({ can_give: false, allowance: null });
    const limited = r.people.filter((p: { can_give: boolean; unlimited: boolean }) => p.can_give && !p.unlimited);
    for (const p of limited) expect(p.left).toBe(Math.max(0, p.allowance - p.used));
    expect(r.company.allowance).toBe(limited.reduce((n: number, p: { allowance: number }) => n + p.allowance, 0));
    expect(r.company.used).toBe(limited.reduce((n: number, p: { used: number }) => n + p.used, 0));
    expect(r.company.unlimited_givers).toBe(1);
    expect(r.spot_awards.find((a: { award_id: string }) => a.award_id === awardId)).toEqual({ award_id: awardId, name: "Star", points_each: 50, period: "monthly", budget: 3, used: 1, left: 2, resets_on: "2027-01-01" });
    // Only a group's members.
    const group = await store.saveGroup(null, { name: "Two", memberIds: [people[2]!.id, people[3]!.id] });
    const g = (await call(token, "kudos_point_budget", { group_id: group })).result.structuredContent!;
    expect(g.people.map((p: { person_id: string }) => p.person_id).sort()).toEqual([people[2]!.id, people[3]!.id].sort());
    // The company's totals stay the whole company's; the group's are on `group`.
    expect(g.company).toEqual(r.company);
    const mine = g.people.filter((p: { can_give: boolean; unlimited: boolean }) => p.can_give && !p.unlimited);
    expect(g.group).toMatchObject({ group_id: group, group: "Two", allowance: mine.reduce((n: number, p: { allowance: number }) => n + p.allowance, 0), used: mine.reduce((n: number, p: { used: number }) => n + p.used, 0) });
    store.settings.pointsEnabled = false;
    expect((await call(token, "kudos_point_budget")).result.structuredContent).toEqual({ points_enabled: false });
  });

  it("kudos_upcoming_dates: special dates (not hidden built-ins), birthdays as month and day only, anniversaries; opt-outs left out", async () => {
    const { token } = await makeToken(["read"]);
    const [a, b, c] = store.people.filter((p) => p.isActive && !p.isBot && !p.isGuest);
    store.celebrations = [
      { personId: a!.id, kind: "birthday", month: 12, day: 20, year: null },
      { personId: b!.id, kind: "birthday", month: 12, day: 21, year: null },
      { personId: c!.id, kind: "work_anniversary", month: 12, day: 22, year: 2020 },
    ];
    store.celebrationPrefs = [{ personId: b!.id, birthdayPost: false, anniversaryPost: true }];
    await store.saveSpecialDate(null, { name: "Year-end party", month: 12, day: 18, year: null, recurringYearly: true, note: "Office", actor: ADMIN });
    await store.setBuiltinDateHidden({ key: "christmas_eve", name: "Christmas Eve", hidden: true, actor: ADMIN });
    // Every holiday set on (the default leaves Christmas out: see "holiday sets" below), so a hidden built-in is the only one left out.
    await store.updateSettings({ holidaySets: ["secular", "jewish", "other_religious"] });
    const r = (await call(token, "kudos_upcoming_dates", { days: 30 })).result.structuredContent!;
    expect(r.window).toEqual({ from: "2026-12-16", to: "2027-01-14", days: 30, time_zone: "Asia/Hebron" });
    expect(r.holiday_sets).toEqual(["secular", "jewish", "other_religious"]);
    expect(r.special_dates.map((d: { name: string }) => d.name)).toEqual(["Year-end party", "Christmas Day", "New Year's Eve", "New Year's Day"]);
    expect(r.special_dates[0]).toEqual({ date: "2026-12-18", in_days: 2, name: "Year-end party", built_in: false, repeats_yearly: true, note: "Office" });
    expect(r.birthdays).toEqual([{ person_id: a!.id, name: a!.realName ?? a!.displayName, month: 12, day: 20, label: "December 20", in_days: 4 }]);
    expect(JSON.stringify(r.birthdays)).not.toMatch(/20(2\d|1\d)|year|age/i);
    expect(r.work_anniversaries).toEqual([{ person_id: c!.id, name: c!.realName ?? c!.displayName, date: "2026-12-22", in_days: 6, years: 6 }]);
  });
});

describe("draft tools: drafts only", () => {
  it("an announcement and each kind of proposal become waiting drafts; nothing is posted, given or changed", async () => {
    const { token, id } = await makeToken();
    const people = store.people.filter((p) => p.isActive && !p.isBot && !p.isGuest);
    const group = await store.saveGroup(null, { name: "Ops", memberIds: [people[0]!.id] });
    const awardId = await store.saveAward(null, { name: "Hero", emoji: "", description: "", points: 25, budgetCount: null, period: "monthly", active: true, actor: ADMIN });
    const beforeDrafts = sideEffects();
    const a = await call(token, "kudos_draft_announcement", { title: "Happy Hanukkah!", body: "Lights all week.\n\n@channel", gif_url: GIF, audience_group_ids: [group], proposed_date: "2026-12-20", rationale: "Holiday" });
    expect(a.result.content[0]!.text).toContain("draft_id");
    expect(a.result.structuredContent).toEqual({ draft_id: expect.any(String), status: "pending", created: true, message: "Waiting for admin approval" });
    for (const kind of ["giveaway", "incentive"]) {
      const p = await call(token, "kudos_draft_proposal", { kind, title: `A ${kind}`, body: "Details", suggested_points: 100, audience_person_ids: [people[1]!.id] });
      expect(p.result.structuredContent!.message).toBe("Waiting for admin approval");
    }
    const s = await call(token, "kudos_draft_proposal", { kind: "spot_award", title: "Give Hero", body: "For the launch", award_id: awardId, audience_person_ids: [people[2]!.id] });
    expect(s.result.isError).toBe(false);
    expect(sideEffects()).toBe(beforeDrafts);
    expect(slack.posted).toHaveLength(0);
    const drafts = await store.listCoachDrafts();
    expect(drafts.map((d) => [d.kind, d.status, d.tokenId]).sort()).toEqual([
      ["announcement", "pending", id],
      ["giveaway", "pending", id],
      ["incentive", "pending", id],
      ["spot_award", "pending", id],
    ]);
    const ann = drafts.find((d) => d.kind === "announcement")!;
    expect(ann).toMatchObject({ title: "Happy Hanukkah!", body: "Lights all week.\n\n@channel", gifUrl: GIF, audienceGroupIds: [group], proposedDate: "2026-12-20", rationale: "Holiday" });
    // The link was checked with one HEAD request, no redirects followed; proposals carry no GIF.
    expect(gifFetch).toHaveBeenCalledTimes(1);
    expect(gifFetch.mock.calls[0]).toEqual([GIF, expect.objectContaining({ method: "HEAD", redirect: "manual" })]);
    for (const d of drafts.filter((x) => x.kind !== "announcement")) expect(d.gifUrl).toBeNull();
    expect(drafts.find((d) => d.kind === "spot_award")).toMatchObject({ awardId, suggestedPoints: null });
  });

  it("the same idempotency key returns the first draft; at most 50 waiting per bot", async () => {
    const { token } = await makeToken();
    const first = await call(token, "kudos_draft_announcement", { body: "Once", idempotency_key: "retry-key-0001" });
    const again = await call(token, "kudos_draft_announcement", { body: "Once more", idempotency_key: "retry-key-0001" });
    expect(again.result.structuredContent).toEqual({ ...first.result.structuredContent, created: false });
    expect(store.coachDrafts).toHaveLength(1);
    // Once an admin decided, a retry with the key says so.
    await store.decideCoachDraft({ id: first.result.structuredContent!.draft_id, decision: "decline", actor: ADMIN, reason: null });
    expect((await call(token, "kudos_draft_announcement", { body: "Once", idempotency_key: "retry-key-0001" })).result.structuredContent).toEqual({
      draft_id: first.result.structuredContent!.draft_id,
      status: "declined",
      created: false,
      message: "Declined by an admin",
    });
    // A retry answers with the draft before anything is checked again: even if its GIF host is down now.
    const withGif = await call(token, "kudos_draft_announcement", { body: "With a GIF", gif_url: GIF, idempotency_key: "retry-gif-0001" });
    gifFetch.mockClear();
    gifFetch.mockRejectedValue(new TypeError("fetch failed"));
    expect((await call(token, "kudos_draft_announcement", { body: "With a GIF", gif_url: GIF, idempotency_key: "retry-gif-0001" })).result.structuredContent).toEqual({
      ...withGif.result.structuredContent,
      created: false,
    });
    expect(gifFetch).not.toHaveBeenCalled();
    await store.decideCoachDraft({ id: withGif.result.structuredContent!.draft_id, decision: "decline", actor: ADMIN, reason: null });
    // The declined ones don't count: 50 more may wait.
    for (let i = 0; i < MAX_PENDING_DRAFTS_PER_BOT; i++) expect((await call(token, "kudos_draft_announcement", { body: `Note ${i}` })).result.isError).toBe(false);
    const over = await call(token, "kudos_draft_announcement", { body: "One too many" });
    expect(over.result).toEqual({ isError: true, content: [{ type: "text", text: "This bot already has 50 drafts waiting for an admin" }] });
    // Another bot has its own 50.
    const other = await makeToken(["draft"], "Second bot");
    expect((await call(other.token, "kudos_draft_announcement", { body: "Mine" })).result.isError).toBe(false);
  });

  it("no MCP call of any kind writes the ledger, posts to Slack or changes settings, awards or challenges", async () => {
    const { token } = await makeToken();
    const before = sideEffects();
    await rpc(token, "initialize", {});
    await rpc(token, "tools/list");
    for (const t of COACH_TOOLS) await call(token, t.name, t.name === "kudos_draft_proposal" ? { kind: "giveaway", title: "x", body: "y", suggested_points: 500 } : t.name === "kudos_draft_announcement" ? { body: "Hello" } : {});
    await call(token, "kudos_give_points", { amount: 1000 });
    expect(sideEffects()).toBe(before);
  });
});

describe("scheduled announcements and holiday sets (Avi, Dec 20, 2026)", () => {
  it("kudos_draft_announcement still only saves a draft; its description says an admin posts it now or schedules it; proposed_send_at is only a prefill", async () => {
    const tool = COACH_TOOLS.find((t) => t.name === "kudos_draft_announcement")!;
    expect(tool.description).toContain("Nothing is posted and nothing is scheduled by this tool");
    expect(tool.description).toContain("either posting it now or scheduling it for a later date and time");
    expect(tool.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    expect(COACH_TOOLS.find((t) => t.name === "kudos_draft_proposal")!.inputSchema.properties).not.toHaveProperty("proposed_send_at");
    const { token } = await makeToken();
    const before = sideEffects();
    const withOffset = await call(token, "kudos_draft_announcement", { body: "Lights all week", proposed_send_at: "2026-12-24T09:00:00+02:00", proposed_date: "2026-12-24" });
    expect(withOffset.result.isError).toBe(false);
    expect(withOffset.result.structuredContent).toMatchObject({ status: "pending", created: true, message: "Waiting for admin approval" });
    expect(await store.getCoachDraft(withOffset.result.structuredContent!.draft_id)).toMatchObject({
      status: "pending",
      proposedSendAt: new Date("2026-12-24T07:00:00Z"),
      proposedDate: "2026-12-24",
      scheduledFor: null,
      postingClaimedAt: null,
    });
    // "YYYY-MM-DDTHH:MM" is read in the company's time zone (Asia/Hebron, UTC+2 in winter).
    const local = await call(token, "kudos_draft_announcement", { body: "Party time", proposed_send_at: "2026-12-31T16:30" });
    expect((await store.getCoachDraft(local.result.structuredContent!.draft_id))!.proposedSendAt).toEqual(new Date("2026-12-31T14:30:00Z"));
    // Nothing posted, scheduled or changed.
    expect(sideEffects()).toBe(before);
    expect(store.coachDrafts.every((d) => d.scheduledFor === null)).toBe(true);
  });

  it("proposed_send_at: from now to a year ahead, a real time, the same day as proposed_date, announcements only", async () => {
    const { token } = await makeToken();
    const err = async (name: string, args: unknown) => {
      const r = await call(token, name, args);
      expect(r.result.isError, JSON.stringify(args)).toBe(true);
      return r.result.content[0]!.text;
    };
    // NOW is 12:00 on Dec 16 in Asia/Hebron.
    expect(await err("kudos_draft_announcement", { body: "Hi", proposed_send_at: "2026-12-16T11:00" })).toBe("proposed_send_at must be from now to a year ahead");
    expect(await err("kudos_draft_announcement", { body: "Hi", proposed_send_at: "2028-01-01T09:00:00Z" })).toBe("proposed_send_at must be from now to a year ahead");
    expect(await err("kudos_draft_announcement", { body: "Hi", proposed_send_at: "2027-02-30T09:00" })).toBe("proposed_send_at isn't a real date and time");
    expect(await err("kudos_draft_announcement", { body: "Hi", proposed_send_at: "next Tuesday" })).toMatch(/^proposed_send_at must be ISO 8601 with an offset/);
    expect(await err("kudos_draft_announcement", { body: "Hi", proposed_send_at: "2026-12-24T09:00", proposed_date: "2026-12-25" })).toBe("proposed_date and proposed_send_at are different days in Asia/Hebron");
    expect(await err("kudos_draft_proposal", { kind: "giveaway", title: "x", body: "y", proposed_send_at: "2026-12-24T09:00" })).toBe("Unknown argument: proposed_send_at");
    expect(store.coachDrafts).toHaveLength(0);
  });

  it("kudos_upcoming_dates: by default only Secular / US and Jewish built-ins (no Christmas), holiday_sets says which are on; a set turned off drops its dates; custom dates always stay", async () => {
    const description = COACH_TOOLS.find((t) => t.name === "kudos_upcoming_dates")!.description;
    expect(description).toContain("built-in holidays only from the holiday sets an admin turned on");
    expect(description).toContain("other_religious: Christian / other religious holidays");
    expect(description).toContain("by default secular and jewish are on");
    const { token } = await makeToken(["read"]);
    await store.saveSpecialDate(null, { name: "Year-end party", month: 12, day: 18, year: null, recurringYearly: true, note: null, actor: ADMIN });
    const names = async (days: number) => {
      const r = (await call(token, "kudos_upcoming_dates", { days })).result.structuredContent!;
      return { sets: r.holiday_sets as string[], names: (r.special_dates as { name: string }[]).map((d) => d.name) };
    };
    expect(await names(30)).toEqual({ sets: ["secular", "jewish"], names: ["Year-end party", "New Year's Eve", "New Year's Day"] });
    // Jewish holidays further out: Tu BiShvat (Jan 23, 2027) and Purim (Mar 23, 2027).
    expect((await names(100)).names).toEqual(expect.arrayContaining(["Tu BiShvat", "Purim"]));
    expect((await names(100)).names).not.toContain("St. Patrick's Day");
    await store.updateSettings({ holidaySets: ["jewish"] });
    expect(await names(30)).toEqual({ sets: ["jewish"], names: ["Year-end party"] });
    await store.updateSettings({ holidaySets: [] });
    expect(await names(366)).toEqual({ sets: [], names: ["Year-end party"] });
    await store.updateSettings({ holidaySets: ["other_religious"] });
    expect((await names(30)).names).toEqual(["Year-end party", "Christmas Eve", "Christmas Day"]);
  });
});
