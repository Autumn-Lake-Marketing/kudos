/**
 * The Kudos MCP server (/api/mcp): MCP's Streamable HTTP transport, implemented directly on the Web
 * Request / Response APIs (no SDK). The client POSTs one JSON-RPC 2.0 message; requests get one
 * JSON answer (no server stream is offered, so GET and DELETE are 405), notifications and
 * responses get 202. Stateless: no session id. Methods: initialize, ping, tools/list, tools/call.
 *
 * Every request, in order:
 * 1. an Origin header, when sent, must be the site's own (DNS rebinding);
 * 2. "Authorization: Bearer <token>": hashed, looked up, compared again in constant time; missing,
 *    unknown and revoked tokens get 401 with no detail (logged without the token);
 * 3. the token's rate limit (BOT_LIMITS: 60 a minute, 1,000 a day): over it, 429 (logged);
 * 4. the body (64 KB at most), parsed and checked; then the method. A tool needs its scope (read /
 *    draft): without it the call is a tool error, logged as denied.
 * Every call is logged in kudos_bot_calls (tool, outcome, a short argument summary, duration).
 * The store is the service role's, used only after step 2. Errors are plain words: no stack
 * traces, no SQL.
 */
import type { KudosStore } from "@/lib/data/store";
import type { BotCallOutcome } from "@/lib/domain/types";
import { argsSummary } from "./args";
import { BOT_LIMITS, MAX_MCP_BODY_BYTES } from "./limits";
import { bearerToken, hashToken, sameHash } from "./tokens";
import { COACH_TOOLS, runTool, toolByName } from "./tools";

/** Protocol versions this server speaks, newest first (the latest published MCP revision first). */
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export const SERVER_INFO = { name: "kudos-coach", title: "Kudos", version: "1.0.0" } as const;

export interface McpDeps {
  /** The service-role store (only touched after the token check). */
  store: KudosStore;
  now: () => Date;
  timeZone: string;
  /** For checking a draft's GIF link (tests pass a mock). */
  fetchImpl?: typeof fetch;
  /** This site's origin (https://kudos.example.com), or null when unknown. */
  siteOrigin: string | null;
}

type JsonRpcId = string | number;

/** The MCP methods the call log names as they are. */
const KNOWN_METHODS: ReadonlySet<string> = new Set([
  "initialize",
  "ping",
  "tools/list",
  "tools/call",
  "notifications/initialized",
  "notifications/cancelled",
  "notifications/progress",
  "notifications/roots/list_changed",
]);
type Json = Record<string, unknown>;

const HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" };

const rpcError = (id: JsonRpcId | null, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
const rpcResult = (id: JsonRpcId, result: Json) => ({ jsonrpc: "2.0", id, result });

function reply(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
}

/** 405 for GET (no server-sent event stream is offered) and DELETE (no sessions). */
export function methodNotAllowed(): Response {
  return reply(rpcError(null, -32000, "Method not allowed. Send JSON-RPC messages with POST."), 405, { allow: "POST" });
}

/** The negotiated protocol version: the client's when we speak it, else our latest. */
export function negotiateVersion(requested: unknown): string {
  return typeof requested === "string" && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
}

/** Reads at most `max` bytes of the body; null when it's longer. */
async function readBody(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(all);
}

const isId = (v: unknown): v is JsonRpcId => (typeof v === "string" && v.length <= 200) || (typeof v === "number" && Number.isFinite(v));

/** The tool output as MCP wants it: the JSON as text, and the same as structured content. */
function toolResult(data: Json) {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false };
}
function toolError(message: string) {
  return { content: [{ type: "text", text: message }], isError: true };
}

export async function handleMcpPost(request: Request, deps: McpDeps): Promise<Response> {
  const started = Date.now();
  let tokenId: string | null = null;
  const log = async (tool: string, outcome: BotCallOutcome, summary = "") => {
    try {
      await deps.store.logBotCall({ tokenId, tool, outcome, summary, durationMs: Date.now() - started });
    } catch (error) {
      console.error("MCP call not logged", error instanceof Error ? error.name : typeof error);
    }
  };
  const unauthorized = async (why: string) => {
    await log("auth", "unauthorized", why);
    return reply(rpcError(null, -32001, "Unauthorized"), 401, { "www-authenticate": 'Bearer realm="kudos"' });
  };

  // 1. Origin (browsers send it; a bot's server usually doesn't).
  const origin = request.headers.get("origin");
  if (origin !== null && (!deps.siteOrigin || origin !== deps.siteOrigin)) {
    await log("origin", "unauthorized", "origin refused");
    return reply(rpcError(null, -32000, "Forbidden"), 403);
  }

  // 2. The bot token.
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return unauthorized("no token or malformed");
  const hash = hashToken(token);
  let auth: Awaited<ReturnType<KudosStore["authenticateBot"]>>;
  try {
    auth = await deps.store.authenticateBot(hash);
  } catch (error) {
    console.error("MCP token check failed", error instanceof Error ? error.name : typeof error);
    return reply(rpcError(null, -32603, "Kudos is unavailable right now. Try again later."), 503);
  }
  if (!auth || !sameHash(auth.tokenHash, hash)) return unauthorized("unknown token");
  if (auth.revoked) {
    tokenId = auth.id;
    return unauthorized("revoked token");
  }
  tokenId = auth.id;

  // 3. Rate limit (every request counts).
  let over: "minute" | "day" | null;
  try {
    over = await deps.store.takeBotRate(auth.id, BOT_LIMITS);
  } catch (error) {
    console.error("MCP rate limit check failed", error instanceof Error ? error.name : typeof error);
    return reply(rpcError(null, -32603, "Kudos is unavailable right now. Try again later."), 503);
  }
  if (over) {
    await log("rate_limit", "rate_limited", over === "minute" ? `over ${BOT_LIMITS.perMinute}/minute` : `over ${BOT_LIMITS.perDay}/day`);
    const text = over === "minute" ? `Too many calls: at most ${BOT_LIMITS.perMinute} a minute.` : `Too many calls today: at most ${BOT_LIMITS.perDay.toLocaleString("en-US")} a day.`;
    return reply(rpcError(null, -32000, text), 429, { "retry-after": over === "minute" ? "60" : "3600" });
  }

  // 4. The message.
  const text = await readBody(request, MAX_MCP_BODY_BYTES).catch(() => null);
  if (text === null) {
    await log("request", "error", "body too large or unreadable");
    return reply(rpcError(null, -32600, `The request is too large (at most ${MAX_MCP_BODY_BYTES / 1024} KB).`), 413);
  }
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    await log("request", "error", "parse error");
    return reply(rpcError(null, -32700, "Parse error"), 400);
  }
  if (Array.isArray(message)) {
    await log("request", "error", "batch");
    return reply(rpcError(null, -32600, "Batches aren't supported. Send one message per request."), 400);
  }
  if (!message || typeof message !== "object" || (message as Json).jsonrpc !== "2.0") {
    await log("request", "error", "invalid request");
    return reply(rpcError(null, -32600, "Invalid request"), 400);
  }
  const msg = message as Json;
  const method = typeof msg.method === "string" ? msg.method.slice(0, 80) : null;
  const hasId = Object.hasOwn(msg, "id");
  // The log names only methods we know; anything else the client sent isn't written down.
  const logName = method && KNOWN_METHODS.has(method) ? method : hasId ? "unknown method" : "notification";

  // A response or a notification from the client: accepted, nothing to answer.
  if (!method) {
    await log("response", "ok");
    return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });
  }
  if (!hasId) {
    await log(logName, "ok");
    return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });
  }
  if (!isId(msg.id)) {
    await log(logName, "error", "bad id");
    return reply(rpcError(null, -32600, "Invalid request id"), 400);
  }
  const id = msg.id;
  const params = (msg.params && typeof msg.params === "object" && !Array.isArray(msg.params) ? msg.params : {}) as Json;

  // After initialize, clients send the version they agreed; one we don't speak is a 400.
  const headerVersion = request.headers.get("mcp-protocol-version");
  if (method !== "initialize" && headerVersion !== null && !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(headerVersion)) {
    await log(logName, "error", "unsupported protocol version");
    return reply(rpcError(id, -32600, `Unsupported MCP-Protocol-Version. Supported: ${SUPPORTED_PROTOCOL_VERSIONS.join(", ")}.`), 400);
  }

  if (method === "initialize") {
    await log(logName, "ok");
    return reply(
      rpcResult(id, {
        protocolVersion: negotiateVersion(params.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      }),
    );
  }
  if (method === "ping") {
    await log(logName, "ok");
    return reply(rpcResult(id, {}));
  }
  if (method === "tools/list") {
    await log(logName, "ok");
    return reply(
      rpcResult(id, {
        tools: COACH_TOOLS.map((t) => ({ name: t.name, title: t.title, description: `${t.description} Needs the ${t.scope} scope.`, inputSchema: t.inputSchema, annotations: { title: t.title, ...t.annotations } })),
      }),
    );
  }
  if (method === "tools/call") {
    const tool = toolByName(params.name);
    const summary = tool ? argsSummary(params.arguments, tool.inputSchema) : "";
    if (!tool) {
      await log("tools/call", "error", "unknown tool");
      return reply(rpcError(id, -32602, "Unknown tool"));
    }
    if (!auth.scopes.includes(tool.scope)) {
      await log(tool.name, "denied", summary);
      return reply(rpcResult(id, toolError(`This bot's token doesn't have the ${tool.scope} scope.`)));
    }
    try {
      const outcome = await runTool(tool, { store: deps.store, now: deps.now(), timeZone: deps.timeZone, fetchImpl: deps.fetchImpl, tokenId: auth.id }, params.arguments);
      if (!outcome.ok) {
        await log(tool.name, "error", summary);
        return reply(rpcResult(id, toolError(outcome.error)));
      }
      await log(tool.name, "ok", summary);
      return reply(rpcResult(id, toolResult(outcome.data)));
    } catch (error) {
      console.error("MCP tool failed", tool.name, error instanceof Error ? error.name : typeof error);
      await log(tool.name, "error", summary);
      return reply(rpcResult(id, toolError("Something went wrong on the Kudos side. Try again later.")));
    }
  }
  await log(logName, "error", "method not found");
  return reply(rpcError(id, -32601, "Method not found"));
}
