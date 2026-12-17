import { guardHomeView, guardMessage, guardView } from "./blockkit";
import { SlackApiError, type Block, type RespondMessage, type SlackChannel, type SlackClient, type SlackMessage, type SlackUser } from "./client";

/**
 * Records every call instead of talking to Slack. Used by tests and local demo mode. Every
 * message and view goes through the same Block Kit guard as the real client (in tests a payload
 * Slack would refuse throws).
 */
export class FakeSlackClient implements SlackClient {
  readonly posted: (SlackMessage & { ts: string })[] = [];
  readonly openedViews: { triggerId: string; view: Block; viewId: string }[] = [];
  readonly updatedViews: { viewId: string; hash?: string; view: Block }[] = [];
  /** views.publish calls (App Home), in order. */
  readonly publishedHomes: { userId: string; view: Block }[] = [];
  /** Make views.update fail with this Slack error code (e.g. "hash_conflict"). */
  failUpdatesWith: string | null = null;
  /** views.update with one of these hashes fails with hash_conflict (the form changed since); without a hash it goes through. */
  readonly staleHashes = new Set<string>();
  readonly responses: { responseUrl: string; message: RespondMessage }[] = [];
  /** chat.update calls, in order. */
  readonly updatedMessages: (SlackMessage & { ts: string })[] = [];
  /** chat.delete calls, in order. */
  readonly deletedMessages: { channel: string; ts: string }[] = [];
  /** Channels whose chat.update should fail. */
  failUpdatesTo = new Set<string>();
  /** Channels/users whose chat.postMessage should fail, to test partial failures. */
  failPostsTo = new Set<string>();
  /** Picture URLs Slack "can't fetch": a message or view with an image block showing one fails, as Slack does. */
  refusedImages = new Set<string>();
  /** What auth.test says this app's workspace is. */
  teamId: string | null = "T0KUDOS";
  private counter = 0;
  private viewCounter = 0;

  constructor(
    public users: SlackUser[] = [],
    public channels: SlackChannel[] = [{ id: "C0KUDOS", name: "kudos" }],
  ) {}

  async postMessage(message: SlackMessage) {
    message = guardMessage(message, "chat.postMessage");
    if (this.failPostsTo.has(message.channel)) throw new Error(`fake post to ${message.channel} failed`);
    if ((message.blocks ?? []).some((b) => b.type === "image" && this.refusedImages.has(String(b.image_url)))) {
      throw new SlackApiError("chat.postMessage", "invalid_blocks");
    }
    this.counter += 1;
    const ts = `1700000000.${this.counter.toString().padStart(6, "0")}`;
    this.posted.push({ ...message, ts });
    return { channel: message.channel, ts };
  }

  async updateMessage(message: SlackMessage & { ts: string }) {
    message = guardMessage(message, "chat.update");
    if (this.failUpdatesTo.has(message.channel)) throw new SlackApiError("chat.update", "message_not_found");
    this.updatedMessages.push({ ...message });
    const posted = this.posted.find((p) => p.channel === message.channel && p.ts === message.ts);
    if (posted) Object.assign(posted, { text: message.text, blocks: message.blocks });
  }

  async deleteMessage(message: { channel: string; ts: string }) {
    this.deletedMessages.push({ ...message });
    const i = this.posted.findIndex((p) => p.channel === message.channel && p.ts === message.ts);
    if (i >= 0) this.posted.splice(i, 1);
  }

  async openView(triggerId: string, view: Block) {
    this.viewCounter += 1;
    const viewId = `V0FAKE${this.viewCounter.toString().padStart(6, "0")}`;
    this.openedViews.push({ triggerId, view: guardView(view, "views.open"), viewId });
    return viewId;
  }

  async updateView(update: { viewId: string; hash?: string; view: Block }) {
    update = { ...update, view: guardView(update.view, "views.update") };
    if (this.failUpdatesWith) throw new SlackApiError("views.update", this.failUpdatesWith);
    if (update.hash !== undefined && this.staleHashes.has(update.hash)) throw new SlackApiError("views.update", "hash_conflict");
    if (((update.view.blocks as Block[] | undefined) ?? []).some((b) => b.type === "image" && this.refusedImages.has(String(b.image_url)))) {
      throw new SlackApiError("views.update", "invalid_arguments");
    }
    this.updatedViews.push(update);
  }

  async publishHome(userId: string, view: Block) {
    this.publishedHomes.push({ userId, view: guardHomeView(view, "views.publish") });
  }

  async getPermalink(channel: string, messageTs: string) {
    return `https://example.slack.com/archives/${channel}/p${messageTs.replace(".", "")}`;
  }

  async getUser(userId: string) {
    return this.users.find((u) => u.id === userId) ?? null;
  }

  async listUsers() {
    return [...this.users];
  }

  async listPublicChannels() {
    return [...this.channels];
  }

  async respond(responseUrl: string, message: RespondMessage) {
    this.responses.push({ responseUrl, message: guardMessage(message, "response_url") });
  }

  async getTeamId() {
    return this.teamId;
  }

  /** Messages posted to a channel (C...) vs. DMs to users (U...). */
  postsTo(channel: string) {
    return this.posted.filter((p) => p.channel === channel);
  }
}
