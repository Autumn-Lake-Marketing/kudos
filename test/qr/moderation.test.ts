/**
 * Moderation (step 6): the QR inbox (waiting first, the visitor's email for admins only), the
 * inbox action and the Slack buttons. A visitor's note never posts before approval; approving
 * posts one card in the kudos channel (escaped, marked as from a visitor) and DMs the people it's
 * for; a second approve (site or Slack) posts nothing and says who did it; reject and spam post
 * nothing; a teammate's note becomes their kudos (source 'qr'); members can't moderate; every
 * card and DM passes the Block Kit guard.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { SessionUser } from "@/lib/auth/authorize";
import type { Person, QrCode, QrRecognition } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { shareVisitorNote } from "@/lib/qr/moderation";
import { newQrToken } from "@/lib/qr/token";
import { assertValidBlocks } from "@/lib/slack/blockkit";
import { handleInteraction } from "@/lib/slack/handlers";
import { QR_APPROVE_ACTION_ID, QR_REJECT_ACTION_ID, QR_SPAM_ACTION_ID } from "@/lib/slack/ids";
import { qrModeratorMessage, visitorCard, visitorDm } from "@/lib/slack/qr-messages";
import { KUDOS_CHANNEL, setup } from "../slack/fixtures";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, env: null as unknown as ReturnType<typeof setup>, deferred: [] as (() => Promise<void>)[] }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.env.store,
  getOwnerReader: () => ctx.env.store,
  getAdminDeps: async () => ({ store: ctx.env.store, slack: ctx.env.slack }),
  getPointsWriter: async () => ctx.env.store,
  getQrStore: () => ctx.env.store,
  getNotificationSlack: () => ctx.env.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { default: InboxPage } = await import("@/app/admin/recognition/qr-inbox/page");
const { moderateQrAction } = await import("@/app/admin/recognition/qr-inbox/actions");

let people: Map<string, Person>;
const pid = (slackId: string) => people.get(slackId)!.id;
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
let keys = 0;
const key = () => `moderation-key-${(keys += 1).toString().padStart(8, "0")}`;
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const runDeferred = async () => {
  for (const task of ctx.deferred.splice(0)) await task();
};
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
const channelPosts = () => ctx.env.slack.posted.filter((p) => p.channel === KUDOS_CHANNEL);

async function addCode(over: Partial<QrCode> = {}): Promise<QrCode> {
  const id = await ctx.env.store.saveQrCode(null, { label: "Front desk", mode: "external", moderated: true, scope: "everyone", groupIds: [], personIds: [], headline: null, prompt: null, active: true, token: newQrToken(), ...over });
  return (await ctx.env.store.getQrCode(id))!;
}
async function visitorNote(code: QrCode, over: { message?: string; name?: string; org?: string | null; recipients?: string[] } = {}): Promise<QrRecognition> {
  const sent = await ctx.env.store.submitQr({
    codeId: code.id,
    mode: "external",
    requestKey: key(),
    clientHash: "client-hash-000000001",
    recipientIds: over.recipients ?? [pid("U0ALICE")],
    message: over.message ?? "Alice found our lost luggage!",
    name: over.name ?? "Dana Visitor",
    org: over.org === undefined ? "Acme Travel" : over.org,
    email: "dana@example.com",
    timeZone: "Asia/Hebron",
  });
  if (sent.kind !== "recognition") throw new Error("expected a note");
  return sent.recognition;
}
const click = (slackId: string, actionId: string, id: string) =>
  handleInteraction(ctx.env.deps, { type: "block_actions", user: { id: slackId }, trigger_id: `trig-${slackId}`, response_url: `https://hooks.slack.com/actions/T0/${slackId}`, actions: [{ action_id: actionId, value: id }] } as never);

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
  ctx.env = setup();
  ctx.deferred = [];
  ctx.env.slack.users.push({ id: "U0OWNER", profile: { email: PLACEHOLDER_OWNER_EMAILS[0]!, display_name: "Owner" } });
  people = await ensurePeople(ctx.env.deps, ["U0GIVER", "U0ALICE", "U0BOB", "U0CARA", "U0OWNER"]);
  await ctx.env.store.setRole(pid("U0CARA"), "admin");
  ctx.user = as(people.get("U0CARA")!.email!);
});
afterEach(() => vi.unstubAllEnvs());

describe("the QR inbox", () => {
  it("lists waiting notes oldest first, with the visitor's email (admins only) and the three decisions", async () => {
    const code = await addCode();
    await visitorNote(code, { message: "First one" });
    ctx.env.store.qrRecognitions[0]!.createdAt = new Date(Date.now() - 60_000);
    await visitorNote(code, { message: "Second one" });
    const page = await html(InboxPage());
    expect(page.indexOf("First one")).toBeLessThan(page.indexOf("Second one"));
    expect(page).toContain("dana@example.com");
    expect(page).toContain("Approve and share");
    expect(page).toContain("Mark spam");
    expect(page).toContain("Front desk");
    ctx.user = as(people.get("U0BOB")!.email!);
    await expect(InboxPage()).rejects.toThrow("REDIRECT:/not-allowed");
  });

  it("approve: one card in the kudos channel (escaped, from a visitor), DMs to the people it's for, moderators' DMs redrawn; a second approve posts nothing", async () => {
    const code = await addCode();
    const note = await visitorNote(code, { message: "<!channel> @here see <https://evil.example|this> & thanks", name: "*Dana* <!here>", recipients: [pid("U0ALICE"), pid("U0BOB")] });
    await (await import("@/lib/qr/moderation")).notifyQrModerators(ctx.env.deps, note);
    const moderatorDms = ctx.env.slack.posted.length;
    expect(moderatorDms).toBe(2); // Cara (admin) and the owner
    expect(channelPosts()).toEqual([]);
    expect(await moderateQrAction(null, form({ id: note.id, decision: "approve", note: "Lovely" }))).toEqual({ ok: true, message: "Approved. It's being posted in the kudos channel, and they'll get a DM." });
    expect(channelPosts()).toEqual([]); // only after the response
    await runDeferred();
    const [card] = channelPosts();
    const text = JSON.stringify(card!.blocks);
    expect(text).toContain("<@U0ALICE> and <@U0BOB>");
    expect(text).toContain("From a visitor");
    expect(text).toContain("Acme Travel");
    expect(text).not.toMatch(/<!channel>|<!here>|<https:\/\/evil|dana@example\.com/);
    expect(text).toContain("&lt;https://evil.example|this&gt; &amp;amp; thanks".replace("&amp;amp;", "&amp;"));
    expect(ctx.env.slack.posted.filter((p) => p.channel === "U0ALICE" || p.channel === "U0BOB")).toHaveLength(2);
    expect((await ctx.env.store.getQrRecognition(note.id))!.slackMessageTs).toBe(card!.ts);
    // Every moderator DM was redrawn without its buttons.
    expect(ctx.env.slack.updatedMessages.length).toBeGreaterThanOrEqual(2);
    for (const m of ctx.env.slack.updatedMessages) expect(JSON.stringify(m.blocks)).not.toContain(QR_APPROVE_ACTION_ID);
    // Another admin approving again: nothing posted, told who did it.
    ctx.user = as(PLACEHOLDER_OWNER_EMAILS[0]!);
    expect(await moderateQrAction(null, form({ id: note.id, decision: "approve" }))).toMatchObject({ ok: false, message: expect.stringMatching(/^Already approved by .+\. Nothing changed\.$/) });
    await runDeferred();
    expect(channelPosts()).toHaveLength(1);
  });

  it("reject and spam post nothing; spam says the device is blocked", async () => {
    const code = await addCode();
    const a = await visitorNote(code);
    const b = await visitorNote(code);
    expect(await moderateQrAction(null, form({ id: a.id, decision: "reject" }))).toEqual({ ok: true, message: "Rejected. Nothing was posted." });
    expect((await moderateQrAction(null, form({ id: b.id, decision: "spam" })))?.message).toMatch(/Marked as spam/);
    await runDeferred();
    expect(channelPosts()).toEqual([]);
    expect(ctx.env.slack.posted.filter((p) => p.channel === "U0ALICE")).toEqual([]);
    expect(await moderateQrAction(null, form({ id: a.id, decision: "maybe" }))).toEqual({ ok: false, message: "Pick approve, reject or spam." });
  });

  it("a teammate's note (moderated internal code) becomes their kudos; they can't approve their own", async () => {
    const code = await addCode({ mode: "internal", moderated: true });
    const sent = await ctx.env.store.submitQr({ codeId: code.id, mode: "internal", requestKey: key(), clientHash: "client-hash-000000002", recipientIds: [pid("U0ALICE")], message: "Thanks for the <!here> cover", giverId: pid("U0CARA"), timeZone: "Asia/Hebron" });
    if (sent.kind !== "recognition") throw new Error("expected a note");
    expect(await moderateQrAction(null, form({ id: sent.recognition.id, decision: "approve" }))).toEqual({ ok: false, message: "You can't moderate your own note. Another admin will." });
    ctx.user = as(PLACEHOLDER_OWNER_EMAILS[0]!);
    expect(await moderateQrAction(null, form({ id: sent.recognition.id, decision: "approve" }))).toEqual({ ok: true, message: "Approved. It's sent as a kudos from them and is being posted in the kudos channel." });
    await runDeferred();
    const kudos = ctx.env.store.kudos.filter((k) => k.source === "qr");
    expect(kudos).toHaveLength(1);
    expect(kudos[0]).toMatchObject({ giverId: pid("U0CARA"), recipientIds: [pid("U0ALICE")] });
    expect(channelPosts()).toHaveLength(1);
    expect(JSON.stringify(channelPosts()[0]!.blocks)).not.toContain("<!here>");
    expect(ctx.env.slack.posted.some((p) => p.channel === "U0ALICE")).toBe(true);
  });
});

describe("when the channel post fails", () => {
  it("the moderators' DM doesn't say shared; the daily run posts the card once (no second DMs) and redraws the DM; the inbox says it isn't posted yet", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    const { notifyQrModerators } = await import("@/lib/qr/moderation");
    await notifyQrModerators(ctx.env.deps, note);
    const post = ctx.env.slack.postMessage.bind(ctx.env.slack);
    const spy = vi.spyOn(ctx.env.slack, "postMessage").mockImplementation(async (m) => {
      if (m.channel === KUDOS_CHANNEL) throw new Error("channel_not_found");
      return post(m);
    });
    await moderateQrAction(null, form({ id: note.id, decision: "approve" }));
    await runDeferred();
    expect(channelPosts()).toEqual([]);
    expect(ctx.env.slack.posted.filter((p) => p.channel === "U0ALICE")).toHaveLength(1);
    const last = ctx.env.slack.updatedMessages.at(-1)!;
    expect(JSON.stringify(last.blocks)).toContain("Approved");
    expect(JSON.stringify(last.blocks)).not.toContain("Shared in the kudos channel");
    expect(await html(InboxPage({ searchParams: Promise.resolve({ status: "approved" }) }))).toContain("Not posted in Slack yet");
    spy.mockRestore();
    const { runQrRecognition } = await import("@/lib/qr/cron");
    const later = new Date(Date.now() + 15 * 60_000);
    const run = await runQrRecognition(ctx.env.deps, { now: later, timeZone: "Asia/Hebron" });
    expect(run.reposted).toBe(1);
    expect(channelPosts()).toHaveLength(1);
    expect(ctx.env.slack.posted.filter((p) => p.channel === "U0ALICE")).toHaveLength(1);
    expect(JSON.stringify(ctx.env.slack.updatedMessages.at(-1)!.blocks)).toContain("Shared in the kudos channel");
    expect((await runQrRecognition(ctx.env.deps, { now: later, timeZone: "Asia/Hebron", force: true })).reposted).toBe(0);
    expect(channelPosts()).toHaveLength(1);
  });

  it("a note sent long ago and approved today is still reposted (by its approval time)", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    ctx.env.store.qrRecognitions.find((r) => r.id === note.id)!.createdAt = new Date(Date.now() - 120 * 86_400_000);
    const spy = vi.spyOn(ctx.env.slack, "postMessage").mockRejectedValue(new Error("slack down"));
    await moderateQrAction(null, form({ id: note.id, decision: "approve" }));
    await runDeferred();
    spy.mockRestore();
    const { runQrRecognition } = await import("@/lib/qr/cron");
    expect((await runQrRecognition(ctx.env.deps, { now: new Date(Date.now() + 15 * 60_000), timeZone: "Asia/Hebron" })).reposted).toBe(1);
    expect(channelPosts()).toHaveLength(1);
  });

  it("a post whose save fails is deleted, the recipients still get their DM, and the daily run's repost is the only card", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    const save = vi.spyOn(ctx.env.store, "setQrPost").mockRejectedValueOnce(new Error("db down"));
    await moderateQrAction(null, form({ id: note.id, decision: "approve" }));
    await runDeferred();
    save.mockRestore();
    expect(channelPosts()).toEqual([]);
    expect(ctx.env.slack.deletedMessages).toHaveLength(1);
    expect(ctx.env.slack.posted.filter((p) => p.channel === "U0ALICE")).toHaveLength(1);
    const { runQrRecognition } = await import("@/lib/qr/cron");
    await runQrRecognition(ctx.env.deps, { now: new Date(Date.now() + 15 * 60_000), timeZone: "Asia/Hebron" });
    expect(channelPosts()).toHaveLength(1);
    expect((await ctx.env.store.getQrRecognition(note.id))!.slackMessageTs).toBe(channelPosts()[0]!.ts);
  });

  it("a save that went through but whose reply was lost keeps the post (and the DMs go)", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    const real = ctx.env.store.setQrPost.bind(ctx.env.store);
    const save = vi.spyOn(ctx.env.store, "setQrPost").mockImplementationOnce(async (id, channel, ts) => {
      await real(id, channel, ts);
      throw new Error("connection reset");
    });
    await moderateQrAction(null, form({ id: note.id, decision: "approve" }));
    await runDeferred();
    save.mockRestore();
    expect(channelPosts()).toHaveLength(1);
    expect(ctx.env.slack.deletedMessages).toEqual([]);
    expect((await ctx.env.store.getQrRecognition(note.id))!.slackMessageTs).toBe(channelPosts()[0]!.ts);
    expect(ctx.env.slack.posted.filter((p) => p.channel === "U0ALICE")).toHaveLength(1);
  });

  it("when it can't tell whether the save went through, the post stays", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    await ctx.env.store.moderateQr({ recognitionId: note.id, adminPersonId: pid("U0CARA"), decision: "approve", note: null, actor: "cara", timeZone: "Asia/Hebron" });
    const approved = (await ctx.env.store.getQrRecognition(note.id))!;
    const save = vi.spyOn(ctx.env.store, "setQrPost").mockRejectedValueOnce(new Error("timeout"));
    const read = vi.spyOn(ctx.env.store, "getQrRecognition").mockRejectedValueOnce(new Error("db down"));
    const errors = await shareVisitorNote(ctx.env.deps, approved);
    save.mockRestore();
    read.mockRestore();
    expect(channelPosts()).toHaveLength(1);
    expect(ctx.env.slack.deletedMessages).toEqual([]);
    expect(errors.some((e) => e.includes("kept; whether it was saved is unknown"))).toBe(true);
  });

  it("approval is refused when someone on the note has left the team", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    ctx.env.store.people.find((p) => p.id === pid("U0ALICE"))!.isActive = false;
    expect(await moderateQrAction(null, form({ id: note.id, decision: "approve" }))).toEqual({ ok: false, message: "Someone on this note has left the team, so it can't be approved. Reject it instead." });
    expect((await moderateQrAction(null, form({ id: note.id, decision: "reject" })))?.ok).toBe(true);
  });
});

describe("Slack buttons on the moderators' DMs", () => {
  it("approve from Slack posts once; a second click is told who did it; members can't", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    expect((await click("U0BOB", QR_APPROVE_ACTION_ID, note.id)).status).toBe(200);
    await ctx.env.flush();
    expect(ctx.env.slack.responses.at(-1)?.message.text).toBe("Only Kudos admins can approve QR notes.");
    expect((await ctx.env.store.getQrRecognition(note.id))!.status).toBe("pending");
    await click("U0CARA", QR_APPROVE_ACTION_ID, note.id);
    await ctx.env.flush();
    expect(channelPosts()).toHaveLength(1);
    await click("U0OWNER", QR_SPAM_ACTION_ID, note.id);
    await ctx.env.flush();
    expect(ctx.env.slack.responses.at(-1)?.message.text).toBe("Already approved by <@U0CARA>. Nothing changed.");
    expect(channelPosts()).toHaveLength(1);
  });

  it("two approvals at once: one acts, one post", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    await Promise.all([click("U0CARA", QR_APPROVE_ACTION_ID, note.id), click("U0OWNER", QR_APPROVE_ACTION_ID, note.id)]);
    await ctx.env.flush();
    expect(channelPosts()).toHaveLength(1);
  });

  it("reject from Slack posts nothing", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    await click("U0CARA", QR_REJECT_ACTION_ID, note.id);
    await ctx.env.flush();
    expect((await ctx.env.store.getQrRecognition(note.id))!.status).toBe("rejected");
    expect(channelPosts()).toEqual([]);
  });

  it("a duplicate post (two shares racing) is deleted: the saved one stays", async () => {
    const code = await addCode();
    const note = await visitorNote(code);
    await ctx.env.store.moderateQr({ recognitionId: note.id, adminPersonId: pid("U0CARA"), decision: "approve", note: null, actor: "cara", timeZone: "Asia/Hebron" });
    const approved = (await ctx.env.store.getQrRecognition(note.id))!;
    await shareVisitorNote(ctx.env.deps, approved);
    await shareVisitorNote(ctx.env.deps, approved);
    expect(channelPosts()).toHaveLength(1);
    expect(ctx.env.slack.deletedMessages).toHaveLength(1);
  });
});

describe("Block Kit", () => {
  it("the moderators' DM (waiting and decided), the visitor card and the recipient's DM are valid Block Kit, with no email", async () => {
    const code = await addCode();
    const note = await visitorNote(code, { message: "x".repeat(1000), name: "N".repeat(80), org: "O".repeat(80) });
    const recipients = [people.get("U0ALICE")!, people.get("U0BOB")!];
    const waiting = qrModeratorMessage(note, { code, recipients });
    assertValidBlocks(waiting.blocks);
    expect(JSON.stringify(waiting)).toContain(QR_SPAM_ACTION_ID);
    await ctx.env.store.moderateQr({ recognitionId: note.id, adminPersonId: pid("U0CARA"), decision: "approve", note: null, actor: "cara", timeZone: "Asia/Hebron" });
    const done = (await ctx.env.store.getQrRecognition(note.id))!;
    const decided = qrModeratorMessage(done, { code, recipients, moderator: people.get("U0CARA")! });
    assertValidBlocks(decided.blocks);
    expect(JSON.stringify(decided)).not.toContain(QR_APPROVE_ACTION_ID);
    assertValidBlocks(visitorCard(done, recipients).blocks);
    assertValidBlocks(visitorDm(done, "https://slack.example/p1").blocks);
    for (const m of [waiting, decided, visitorCard(done, recipients), visitorDm(done, null)]) expect(JSON.stringify(m)).not.toContain("dana@example.com");
  });
});
