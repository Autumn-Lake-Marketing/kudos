import { testSlackApiUrl } from "@/lib/test-mode";
import { guardHomeView, guardMessage, guardView } from "./blockkit";

/** Block Kit JSON. Kept loose on purpose; builders in cards.ts / views.ts produce it. */
export type Block = Record<string, unknown>;

export interface SlackMessage {
  channel: string;
  text: string;
  blocks?: Block[];
}

export interface SlackUser {
  id: string;
  name?: string;
  real_name?: string;
  deleted?: boolean;
  is_bot?: boolean;
  /** Multi-channel guest. */
  is_restricted?: boolean;
  /** Single-channel guest. */
  is_ultra_restricted?: boolean;
  /** The workspace the user belongs to (another one for Slack Connect people). */
  team_id?: string;
  profile?: {
    email?: string;
    display_name?: string;
    real_name?: string;
    title?: string;
    image_72?: string;
  };
}

export interface SlackChannel {
  id: string;
  name: string;
}

/** Everything Kudos needs from Slack. WebSlackClient talks to Slack; FakeSlackClient records calls in tests. */
export interface SlackClient {
  postMessage(message: SlackMessage): Promise<{ channel: string; ts: string }>;
  /** Replace a message the app posted (chat.update; needs only chat:write). */
  updateMessage(message: SlackMessage & { ts: string }): Promise<void>;
  /** Delete a message the app posted (chat.delete; the bot's own messages need only chat:write). */
  deleteMessage(message: { channel: string; ts: string }): Promise<void>;
  /** Opens a modal (views.open); resolves to its view id (null if Slack didn't say), for views.update later. */
  openView(triggerId: string, view: Block): Promise<string | null>;
  /**
   * Replace an open modal (views.update). `hash` is the one Slack sent with the view: if the
   * modal changed since, Slack refuses with `hash_conflict` (a SlackApiError).
   */
  updateView(update: { viewId: string; hash?: string; view: Block }): Promise<void>;
  /** Publish someone's App Home tab (views.publish). */
  publishHome(userId: string, view: Block): Promise<void>;
  getPermalink(channel: string, messageTs: string): Promise<string | null>;
  getUser(userId: string): Promise<SlackUser | null>;
  listUsers(): Promise<SlackUser[]>;
  listPublicChannels(): Promise<SlackChannel[]>;
  /**
   * Reply through a slash command's or a button's response_url (ephemeral by default).
   * `replace_original: true` replaces the message the button was on; false adds a new one.
   */
  respond(responseUrl: string, message: RespondMessage): Promise<void>;
  /** This app's own workspace (auth.test). Throws if Slack can't say (the fake may return null: no check). */
  getTeamId(): Promise<string | null>;
}

export interface RespondMessage {
  text: string;
  blocks?: Block[];
  response_type?: "ephemeral" | "in_channel";
  replace_original?: boolean;
}

export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
  ) {
    super(`Slack ${method} failed: ${code}`);
    this.name = "SlackApiError";
  }
}

/** Slack's own answers that refuse a payload's blocks (e.g. a picture it can't download): nothing was posted or changed. */
const BLOCK_REFUSALS: ReadonlySet<string> = new Set(["invalid_blocks", "invalid_blocks_format", "invalid_arguments"]);

/**
 * Slack refused the blocks, so the same payload without a picture can safely be sent again.
 * Anything else (an HTTP error, a timeout, internal_error / fatal_error, which can partly succeed)
 * may have gone through and is never retried.
 */
export function isBlockRefusal(error: unknown): error is SlackApiError {
  return error instanceof SlackApiError && BLOCK_REFUSALS.has(error.code);
}

const SLACK_API = "https://slack.com/api";

/**
 * Where Slack Web API calls go: slack.com, or the local fake Slack API while test mode is on (the
 * browser tests; src/lib/test-mode.ts: never on Vercel, never with a non-local site or Supabase).
 */
export function slackApiBase(): string {
  return testSlackApiUrl() ?? SLACK_API;
}

export class WebSlackClient implements SlackClient {
  private teamId: Promise<string | null> | null = null;

  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** auth.test once per client. Fails closed: an error (or no team in the answer) throws, and isn't cached. */
  getTeamId() {
    this.teamId ??= this.call<{ team_id?: string }>("auth.test", {}).then((res) => {
      if (!res.team_id) throw new SlackApiError("auth.test", "no_team_id");
      return res.team_id;
    });
    this.teamId.catch(() => {
      this.teamId = null;
    });
    return this.teamId;
  }

  private async call<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const res = await this.fetchImpl(`${slackApiBase()}/${method}`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new SlackApiError(method, `http_${res.status}`);
    const json = (await res.json()) as { ok: boolean; error?: string } & T;
    if (!json.ok) throw new SlackApiError(method, json.error ?? "unknown_error");
    return json;
  }

  /** For read methods that only accept form-encoded arguments. */
  private async callForm<T>(method: string, args: Record<string, string>): Promise<T> {
    const res = await this.fetchImpl(`${slackApiBase()}/${method}`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(args).toString(),
    });
    if (!res.ok) throw new SlackApiError(method, `http_${res.status}`);
    const json = (await res.json()) as { ok: boolean; error?: string } & T;
    if (!json.ok) throw new SlackApiError(method, json.error ?? "unknown_error");
    return json;
  }

  async postMessage(message: SlackMessage) {
    const res = await this.call<{ channel: string; ts: string }>("chat.postMessage", {
      ...guardMessage(message, "chat.postMessage"),
      unfurl_links: false,
      unfurl_media: false,
    });
    return { channel: res.channel, ts: res.ts };
  }

  async updateMessage({ ts, ...message }: SlackMessage & { ts: string }) {
    await this.call("chat.update", { ...guardMessage(message, "chat.update"), ts });
  }

  async deleteMessage(message: { channel: string; ts: string }) {
    await this.call("chat.delete", { channel: message.channel, ts: message.ts });
  }

  async openView(triggerId: string, view: Block) {
    const res = await this.call<{ view?: { id?: string } }>("views.open", { trigger_id: triggerId, view: guardView(view, "views.open") });
    return res.view?.id ?? null;
  }

  async updateView({ viewId, hash, view }: { viewId: string; hash?: string; view: Block }) {
    await this.call("views.update", { view_id: viewId, ...(hash ? { hash } : {}), view: guardView(view, "views.update") });
  }

  async publishHome(userId: string, view: Block) {
    await this.call("views.publish", { user_id: userId, view: guardHomeView(view, "views.publish") });
  }

  async getPermalink(channel: string, messageTs: string) {
    try {
      const res = await this.callForm<{ permalink: string }>("chat.getPermalink", { channel, message_ts: messageTs });
      return res.permalink;
    } catch {
      return null;
    }
  }

  async getUser(userId: string) {
    try {
      return (await this.callForm<{ user: SlackUser }>("users.info", { user: userId })).user;
    } catch (error) {
      if (error instanceof SlackApiError && error.code === "user_not_found") return null;
      throw error;
    }
  }

  async listUsers() {
    const users: SlackUser[] = [];
    let cursor = "";
    do {
      const res = await this.callForm<{ members: SlackUser[]; response_metadata?: { next_cursor?: string } }>(
        "users.list",
        { limit: "200", ...(cursor ? { cursor } : {}) },
      );
      users.push(...res.members);
      cursor = res.response_metadata?.next_cursor ?? "";
    } while (cursor);
    return users;
  }

  async listPublicChannels() {
    const channels: SlackChannel[] = [];
    let cursor = "";
    do {
      const res = await this.callForm<{ channels: SlackChannel[]; response_metadata?: { next_cursor?: string } }>(
        "conversations.list",
        { types: "public_channel", exclude_archived: "true", limit: "200", ...(cursor ? { cursor } : {}) },
      );
      channels.push(...res.channels.map((c) => ({ id: c.id, name: c.name })));
      cursor = res.response_metadata?.next_cursor ?? "";
    } while (cursor);
    return channels.sort((a, b) => a.name.localeCompare(b.name));
  }

  async respond(responseUrl: string, message: RespondMessage) {
    // response_url is always a hooks.slack.com URL handed to us in a verified request.
    if (!responseUrl.startsWith("https://hooks.slack.com/")) throw new Error("Unexpected response_url");
    const payload = { response_type: "ephemeral", ...guardMessage(message, "response_url") };
    // In test mode the reply goes to the local fake Slack API (with the URL it was meant for), never to Slack.
    const fake = testSlackApiUrl();
    await this.fetchImpl(fake ? `${fake}/response_url` : responseUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(fake ? { ...payload, response_url: responseUrl } : payload),
    });
  }
}
