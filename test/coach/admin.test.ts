import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { handleMcpPost } from "@/lib/coach/mcp";
import { hashToken } from "@/lib/coach/tokens";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { CoachDraftInput } from "@/lib/data/store";
import type { KudosRole, Person } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { SlackApiError } from "@/lib/slack/client";
import { renderHtml } from "../render";

// The Coach admin pages and actions: Settings → Kudos Coach (bot tokens, call log), Coach drafts
// (edit, decline, approve) and Special dates. Admins and super admins only; nothing a draft says
// happens until an admin approves, and approving a proposal gives nothing.

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient | null,
  path: "/admin/coach-drafts" as string | null,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getCoachStore: () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getQrStore: () => ctx.store,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(ctx.path === null ? {} : { "x-kudos-path": ctx.path }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => ctx.path,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const SITE = "https://kudos.example.com";
const NOT_ALLOWED = "REDIRECT:/not-allowed?reason=admin";

const { default: CoachSettingsPage } = await import("@/app/admin/settings/coach/page");
const { default: CoachDraftsPage } = await import("@/app/admin/coach-drafts/page");
const { default: CoachDraftPage } = await import("@/app/admin/coach-drafts/[id]/page");
const { default: SpecialDatesPage } = await import("@/app/admin/special-dates/page");
const { default: SettingsPage } = await import("@/app/admin/settings/page");
const tokenActions = await import("@/app/admin/settings/coach/actions");
const draftActions = await import("@/app/admin/coach-drafts/actions");
const dateActions = await import("@/app/admin/special-dates/actions");
const { Header } = await import("@/components/Header");

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true });
let admin: Person;
let boss: Person;
let manager: Person;
let member: Person;
let tokenId: string;

function setRole(p: Person, role: KudosRole) {
  ctx.store.giving.set(p.id, { personId: p.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role });
}
function form(fields: Record<string, string | string[]>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
}
const html = (page: Promise<React.ReactNode>) => renderHtml(page);
const page = (id: string) => CoachDraftPage({ params: Promise.resolve({ id }) });

async function draft(over: Partial<CoachDraftInput> = {}) {
  const input: CoachDraftInput = {
    kind: "announcement",
    title: "Happy Hanukkah!",
    body: "Lights all week. @channel <b>",
    gifUrl: null,
    audiencePersonIds: [],
    audienceGroupIds: [],
    suggestedPoints: null,
    awardId: null,
    proposedDate: null,
    rationale: "Hanukkah starts Friday",
    idempotencyKey: null,
    ...over,
  };
  return (await ctx.store.createCoachDraft(tokenId, input)).id;
}

const GIF = "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif";
const GIF2 = "https://media.tenor.com/abcDEF/party.webp";
/** The GIF link check's HEAD requests (always mocked): image/gif unless a test says otherwise. */
let gifFetch: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  gifFetch = vi.fn(async () => new Response(null, { status: 200, headers: { "content-type": "image/webp" } }));
  vi.stubGlobal("fetch", gifFetch);
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  const people = ctx.store.people.filter((p) => p.email && p.isActive && !p.isGuest && !p.isBot && !PLACEHOLDER_OWNER_EMAILS.includes(p.email));
  [admin, boss, manager, member] = [people[0]!, people[1]!, people[2]!, people[3]!];
  setRole(admin, "admin");
  setRole(boss, "super_admin");
  setRole(manager, "rewards_manager");
  ctx.user = as(admin.email!);
  ctx.path = "/admin/coach-drafts";
  tokenId = (await ctx.store.createBotToken({ name: "Kudos Coach", prefix: "kudos_coach_AbCdEf", hash: "a".repeat(64), scopes: ["read", "draft"], actor: "x@example.com" })).id;
});

describe("who may use the Coach pages and actions", () => {
  it("a rewards manager and a member are sent to Admins only from every Coach page, and every Coach action throws first", async () => {
    const id = await draft();
    for (const who of [manager, member]) {
      ctx.user = as(who.email!);
      for (const p of [CoachSettingsPage(), CoachDraftsPage(), page(id), SpecialDatesPage()]) await expect(p, who.displayName).rejects.toThrow(NOT_ALLOWED);
      for (const mod of [tokenActions, draftActions, dateActions]) {
        for (const [name, fn] of Object.entries(mod)) {
          if (typeof fn !== "function") continue;
          await expect((fn as (...a: unknown[]) => Promise<unknown>)(null, form({ id, name: "x", key: "halloween", hidden: "on" })), name).rejects.toThrow(/Admin access required/);
        }
      }
    }
    expect(ctx.store.botTokens).toHaveLength(1);
    expect((await ctx.store.getCoachDraft(id))!.status).toBe("pending");
    expect(ctx.store.specialDates).toHaveLength(0);
    // Signed out: sign-in first.
    ctx.user = null;
    await expect(CoachDraftsPage()).rejects.toThrow(/REDIRECT:\/login\?next=%2Fadmin%2Fcoach-drafts/);
  });

  it("admins and super admins open them all", async () => {
    const id = await draft();
    for (const who of [admin, boss]) {
      ctx.user = as(who.email!);
      expect(await html(CoachSettingsPage())).toContain("<h1>Kudos Coach</h1>");
      expect(await html(CoachDraftsPage())).toContain("<h1>Coach drafts</h1>");
      expect(await html(page(id))).toContain("Announcement draft");
      expect(await html(SpecialDatesPage())).toContain("<h1>Special dates</h1>");
    }
  });

  it("Settings → More settings links Kudos Coach for every admin", async () => {
    const settings = await html(SettingsPage());
    expect(settings).toContain('href="/admin/settings/coach"');
  });
});

describe("bot tokens", () => {
  it("made with a name and scopes; the token comes back once and only its hash is kept; the list shows the prefix", async () => {
    const made = await tokenActions.createBotTokenAction(null, form({ name: "Coach two", scopes: ["read", "draft"] }));
    expect(made).toMatchObject({ ok: true, message: "Token made for “Coach two”." });
    const token = made!.token!;
    expect(token).toMatch(/^kudos_coach_[A-Za-z0-9_-]{43}$/);
    const saved = ctx.store.botTokens.find((t) => t.name === "Coach two")!;
    expect(saved).toMatchObject({ tokenHash: hashToken(token), tokenPrefix: token.slice(0, 18), scopes: ["read", "draft"], createdBy: admin.email });
    expect(JSON.stringify(ctx.store.botTokens)).not.toContain(token);
    const list = await html(CoachSettingsPage());
    expect(list).toContain(`${token.slice(0, 18)}…`);
    expect(list).not.toContain(token);
    expect(list).toContain("Read, Drafts");
    // Read only, and refusals.
    expect(await tokenActions.createBotTokenAction(null, form({ name: "Reader", scopes: ["read"] }))).toMatchObject({ ok: true });
    expect(ctx.store.botTokens.find((t) => t.name === "Reader")!.scopes).toEqual(["read"]);
    expect(await tokenActions.createBotTokenAction(null, form({ name: "No scopes" }))).toEqual({ ok: false, message: "Pick what the bot may do: Read, Drafts or both." });
    expect(await tokenActions.createBotTokenAction(null, form({ name: " ", scopes: ["read"] }))).toMatchObject({ ok: false });
    expect(await tokenActions.createBotTokenAction(null, form({ name: "x".repeat(61), scopes: ["read"] }))).toMatchObject({ ok: false });
  });

  it("the page's form says the token is shown once", async () => {
    const page = await html(CoachSettingsPage());
    expect(page).toContain("Make a token");
    expect(page).toContain(`<code>${SITE}/api/mcp</code>`);
    expect(page).toContain("Authorization: Bearer &lt;token&gt;");
    const { BotTokenForm } = await import("@/components/admin/BotTokenForm");
    const src = (await import("node:fs")).readFileSync(new URL("../../src/components/admin/BotTokenForm.tsx", import.meta.url), "utf8");
    expect(src).toContain("You won&apos;t see this again.");
    expect(src).not.toMatch(/localStorage|sessionStorage|console\.|router\.push|searchParams/);
    expect(typeof BotTokenForm).toBe("function");
  });

  it("revoked: the bot's next call gets 401; revoking twice changes nothing", async () => {
    const made = await tokenActions.createBotTokenAction(null, form({ name: "Revoke me", scopes: ["read"] }));
    const id = ctx.store.botTokens.find((t) => t.name === "Revoke me")!.id;
    const mcp = (token: string) =>
      handleMcpPost(new Request(`${SITE}/api/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }), {
        store: ctx.store,
        now: () => new Date(),
        timeZone: "Asia/Hebron",
        siteOrigin: SITE,
      });
    expect((await mcp(made!.token!)).status).toBe(200);
    expect(await tokenActions.revokeBotTokenAction(null, form({ id }))).toEqual({ ok: true, message: "Revoked. The bot's next call is refused." });
    expect((await mcp(made!.token!)).status).toBe(401);
    expect(await tokenActions.revokeBotTokenAction(null, form({ id }))).toEqual({ ok: true, message: "Already revoked. Nothing changed." });
    const page = await html(CoachSettingsPage());
    expect(page).toContain(`Revoked`);
    // The call log shows the calls, the bot's name and the outcome.
    expect(page).toContain("Latest calls");
    expect(page).toContain("<code>ping</code>");
    expect(page).toContain("Unauthorized");
  });
});

describe("Coach drafts", () => {
  it("the list: waiting first, with the bot, kind, text, rationale; decided ones after", async () => {
    const waiting = await draft();
    const declined = await draft({ kind: "giveaway", title: "Raffle", body: "A raffle", suggestedPoints: 100 });
    await ctx.store.decideCoachDraft({ id: declined, decision: "decline", actor: admin.email!, reason: "Not now" });
    const list = await html(CoachDraftsPage());
    expect(list.indexOf("Happy Hanukkah!")).toBeLessThan(list.indexOf("Raffle"));
    expect(list).toContain("Waiting (1)");
    expect(list).toContain("from Kudos Coach");
    expect(list).toContain("Hanukkah starts Friday");
    expect(list).toContain("Lights all week. @channel &lt;b&gt;");
    expect(list).toContain(`href="/admin/coach-drafts/${waiting}"`);
    expect(list).toContain("100 points");
    expect(list).toContain("Not now");
    expect(list).not.toMatch(/\$/);
  });

  it("a draft's page: Approve (Post now or Schedule for later), Edit (with the GIF link), Decline; the GIF preview; unknown ids are 404", async () => {
    const id = await draft({ gifUrl: GIF });
    const p = await html(page(id));
    // "Approve and post" became the choice of Post now or Schedule for later (Dec 20, 2026).
    expect(p).toContain(">Post now</button>");
    expect(p).toContain(">Schedule for later</button>");
    expect(p).toContain("<span>Time in Asia/Hebron</span>");
    expect(p).toContain("either way it&#x27;s posted once in the kudos channel, with its GIF.");
    expect(p).toContain("Save changes");
    expect(p).toContain(">Decline<");
    expect(p).toContain(`<img src="${GIF}" alt="Happy Hanukkah!" loading="lazy" referrerPolicy="no-referrer"/>`);
    expect(p).toContain(`name="gifUrl" value="${GIF}"`);
    expect(p).toContain('name="removeGif"');
    // The queue shows the preview too; a proposal has no GIF field.
    expect(await html(CoachDraftsPage())).toContain(`<img src="${GIF}"`);
    const proposal = await draft({ kind: "giveaway", title: "Raffle", body: "A raffle" });
    expect(await html(page(proposal))).not.toContain('name="gifUrl"');
    await expect(page("not-a-uuid")).rejects.toThrow("NOT_FOUND");
    await expect(page("8c2f0d4e-1b2a-4c3d-9e8f-0a1b2c3d4e5f")).rejects.toThrow("NOT_FOUND");
  });

  it("edit: title, text, points and audience; marked edited; checks the audience", async () => {
    const id = await draft({ kind: "incentive", title: "Walk more", body: "Steps", suggestedPoints: 20 });
    const group = await ctx.store.saveGroup(null, { name: "Ops", memberIds: [member.id] });
    const saved = await draftActions.editCoachDraftAction(
      null,
      form({ id, title: "Walk more!", body: "10k steps a day", suggestedPoints: "1,500", personIds: [member.id], groupIds: [group] }),
    );
    expect(saved).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({
      title: "Walk more!",
      body: "10k steps a day",
      suggestedPoints: 1500,
      audiencePersonIds: [member.id],
      audienceGroupIds: [group],
      edited: true,
      editedBy: admin.email,
    });
    expect(await draftActions.editCoachDraftAction(null, form({ id, title: "x", body: "y", personIds: ["someone-else"] }))).toMatchObject({ ok: false, message: expect.stringContaining("isn't an active teammate") });
    expect(await draftActions.editCoachDraftAction(null, form({ id, title: "x", body: "y", suggestedPoints: "0" }))).toMatchObject({ ok: false, message: expect.stringContaining("1 to 100,000") });
    expect(await draftActions.editCoachDraftAction(null, form({ id, title: "", body: "y" }))).toMatchObject({ ok: false, message: "Give it a title." });
    expect(await draftActions.editCoachDraftAction(null, form({ id, title: "Fine", body: "y" }))).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ title: "Fine", body: "y", suggestedPoints: null, audiencePersonIds: [], audienceGroupIds: [] });
    // A proposal never takes a GIF, whatever the form sends.
    await draftActions.editCoachDraftAction(null, form({ id, title: "Fine", body: "y", gifUrl: GIF }));
    expect((await ctx.store.getCoachDraft(id))!.gifUrl).toBeNull();
    expect(gifFetch).not.toHaveBeenCalled();
  });

  it("edit an announcement's GIF: kept as it is (not fetched again), replaced by a checked link, removed; a bad link refused", async () => {
    const id = await draft({ gifUrl: GIF });
    const fields = { id, title: "Happy Hanukkah!", body: "Lights all week." };
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, gifUrl: GIF }))).toEqual({ ok: true, message: "Saved." });
    expect(gifFetch).not.toHaveBeenCalled();
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, gifUrl: GIF2 }))).toEqual({ ok: true, message: "Saved." });
    expect(gifFetch).toHaveBeenCalledTimes(1);
    expect(gifFetch.mock.calls[0]).toEqual([GIF2, expect.objectContaining({ method: "HEAD", redirect: "manual" })]);
    expect((await ctx.store.getCoachDraft(id))!.gifUrl).toBe(GIF2);
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, gifUrl: "https://evil.example.com/x.gif" }))).toMatchObject({ ok: false, message: expect.stringContaining("media.giphy.com") });
    gifFetch.mockResolvedValueOnce(new Response(null, { status: 200, headers: { "content-type": "image/png" } }));
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, gifUrl: GIF }))).toEqual({ ok: false, message: "The GIF link isn't a GIF or WebP image." });
    expect((await ctx.store.getCoachDraft(id))!.gifUrl).toBe(GIF2);
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, gifUrl: GIF2, removeGif: "on" }))).toEqual({ ok: true, message: "Saved." });
    expect((await ctx.store.getCoachDraft(id))!.gifUrl).toBeNull();
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, gifUrl: GIF }))).toEqual({ ok: true, message: "Saved." });
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, gifUrl: "" }))).toEqual({ ok: true, message: "Saved." });
    expect((await ctx.store.getCoachDraft(id))!.gifUrl).toBeNull();
    // Text that's too long once formatted for Slack is refused, not cut (a proposal's isn't: it's never posted).
    expect(await draftActions.editCoachDraftAction(null, form({ ...fields, body: "&".repeat(700) }))).toEqual({ ok: false, message: "That text is too long once it's formatted for Slack. Please shorten it." });
    const proposal = await draft({ kind: "giveaway", title: "Raffle", body: "A raffle" });
    expect(await draftActions.editCoachDraftAction(null, form({ id: proposal, title: "Raffle", body: "&".repeat(700) }))).toEqual({ ok: true, message: "Saved." });
  });

  it("decline: with an optional reason; a second decision changes nothing", async () => {
    const id = await draft();
    expect(await draftActions.declineCoachDraftAction(null, form({ id, reason: "  Too early  " }))).toEqual({ ok: true, message: "Declined." });
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "declined", declineReason: "Too early", decidedBy: admin.email });
    expect(await draftActions.declineCoachDraftAction(null, form({ id }))).toMatchObject({ ok: false, message: expect.stringContaining("already declined") });
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toMatchObject({ ok: false, message: expect.stringContaining("already declined") });
    expect(await draftActions.editCoachDraftAction(null, form({ id, title: "x", body: "y" }))).toMatchObject({ ok: false });
    expect(ctx.slack!.posted).toHaveLength(0);
  });

  it("approve an announcement: posted once to the kudos channel (Slack-safe text with its audience), the ts saved; a second click posts nothing", async () => {
    const group = await ctx.store.saveGroup(null, { name: "Design", memberIds: [member.id] });
    member.slackUserId = "U0MEMBER1";
    const id = await draft({ audiencePersonIds: [member.id], audienceGroupIds: [group] });
    const ledger = ctx.store.ledger.length;
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
    expect(ctx.slack!.posted).toHaveLength(1);
    const post = ctx.slack!.posted[0]!;
    expect(post.channel).toBe("C0KUDOS");
    const blocks = JSON.stringify(post.blocks);
    expect(blocks).toContain("*Happy Hanukkah!*");
    // @channel can't ping anyone: a zero-width space breaks it (slackSafe()).
    expect(blocks).toContain("@\u200bchannel");
    expect(blocks).not.toContain("@channel");
    expect(blocks).toContain("&lt;b&gt;");
    expect(post.blocks!.some((b) => b.type === "image")).toBe(false);
    expect(blocks).toContain("For <@U0MEMBER1> and *Design*");
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "approved", decidedBy: admin.email, resultChannel: "C0KUDOS", resultTs: post.ts });
    expect(ctx.store.ledger.length).toBe(ledger);
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toMatchObject({ ok: false, message: expect.stringContaining("already approved") });
    expect(ctx.slack!.posted).toHaveLength(1);
  });

  it("approve an announcement with a GIF: an image block with alt text; if Slack refuses the picture, the text alone (one post)", async () => {
    const id = await draft({ gifUrl: GIF });
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(ctx.slack!.posted[0]!.blocks!.filter((b) => b.type === "image")).toEqual([{ type: "image", image_url: GIF, alt_text: "Happy Hanukkah!" }]);
    const refused = await draft({ title: null, gifUrl: GIF2 });
    ctx.slack!.refusedImages.add(GIF2);
    expect(await draftActions.approveCoachDraftAction(null, form({ id: refused }))).toMatchObject({ ok: true });
    expect(ctx.slack!.posted).toHaveLength(2);
    expect(ctx.slack!.posted[1]!.blocks!.some((b) => b.type === "image")).toBe(false);
    expect(await ctx.store.getCoachDraft(refused)).toMatchObject({ status: "approved", resultTs: ctx.slack!.posted[1]!.ts });
    // Its alt text without a title is "GIF".
    const untitled = await draft({ title: null, gifUrl: GIF });
    await draftActions.approveCoachDraftAction(null, form({ id: untitled }));
    expect(ctx.slack!.posted[2]!.blocks!.find((b) => b.type === "image")).toMatchObject({ alt_text: "GIF" });
  });

  it("two admins approving at once: one post", async () => {
    const id = await draft();
    const [a, b] = await Promise.all([draftActions.approveCoachDraftAction(null, form({ id })), draftActions.approveCoachDraftAction(null, form({ id }))]);
    expect([a!.ok, b!.ok].sort()).toEqual([false, true]);
    expect(ctx.slack!.posted).toHaveLength(1);
  });

  it("Slack refuses: nothing posted, the draft keeps waiting with the error; it can be approved again later", async () => {
    const id = await draft();
    const real = ctx.slack!.postMessage.bind(ctx.slack!);
    ctx.slack!.postMessage = async () => {
      throw new SlackApiError("chat.postMessage", "not_in_channel");
    };
    const refused = await draftActions.approveCoachDraftAction(null, form({ id }));
    expect(refused).toEqual({ ok: false, message: "Slack refused the post (not_in_channel). Nothing was posted. The draft is still waiting." });
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "pending", postingClaimedAt: null, lastError: "Slack refused the post (not_in_channel). Nothing was posted." });
    expect(await html(page(id))).toContain("Last try: Slack refused the post (not_in_channel)");
    ctx.slack!.postMessage = real;
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toMatchObject({ ok: true });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect((await ctx.store.getCoachDraft(id))!.lastError).toBeNull();
  });

  it("Slack doesn't confirm (it may have posted): the draft is held, Approve posts nothing until an admin checks the channel", async () => {
    const id = await draft();
    const real = ctx.slack!.postMessage.bind(ctx.slack!);
    // Slack took the post but the answer was lost.
    ctx.slack!.postMessage = async (m) => {
      await real(m);
      throw new SlackApiError("chat.postMessage", "http_503");
    };
    const lost = await draftActions.approveCoachDraftAction(null, form({ id }));
    expect(lost!.message).toBe("Slack didn't confirm the post (http_503). It may be in the kudos channel. Check the channel, then say whether it's there on this page.");
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "pending", postUncertain: true, postingClaimedAt: null });
    ctx.slack!.postMessage = real;
    // Approving again (even after the lease would have run out) posts nothing.
    for (let i = 0; i < 2; i++) expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/didn't confirm an earlier post/);
    expect(ctx.slack!.posted).toHaveLength(1);
    const p = await html(page(id));
    expect(p).toContain("It&#x27;s in the channel: mark approved");
    expect(p).toContain("It isn&#x27;t there: post it now");
    expect(p).not.toContain("Approve and post");
    expect(p).not.toContain(">Post now</button>");
    expect(p).not.toContain("Schedule for later");
    // A held draft can't be edited (the form is gone, and the action refuses).
    expect(p).not.toContain("Save changes");
    expect(await draftActions.editCoachDraftAction(null, form({ id, title: "x", body: "Edited" }))).toMatchObject({ ok: false, message: expect.stringContaining("held") });
    // The admin finds it there: approved, nothing posted again.
    expect(await draftActions.resolveCoachPostAction(null, form({ id, resolution: "posted" }))).toEqual({ ok: true, message: "Marked approved: it's in the kudos channel. Nothing was posted again." });
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "approved", postUncertain: true, resultTs: null, decidedBy: admin.email });
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(await draftActions.resolveCoachPostAction(null, form({ id, resolution: "not_posted" }))).toMatchObject({ ok: false, message: expect.stringContaining("already approved") });
    expect(ctx.slack!.posted).toHaveLength(1);
  });

  it("…or doesn't find it: posted now, once (two admins answering at once post once)", async () => {
    const id = await draft();
    ctx.slack!.postMessage = async () => {
      throw new SlackApiError("chat.postMessage", "request_timeout");
    };
    await draftActions.approveCoachDraftAction(null, form({ id }));
    expect(ctx.slack!.posted).toHaveLength(0);
    ctx.slack = new FakeSlackClient();
    const [a, b] = await Promise.all([
      draftActions.resolveCoachPostAction(null, form({ id, resolution: "not_posted" })),
      draftActions.resolveCoachPostAction(null, form({ id, resolution: "not_posted" })),
    ]);
    expect([a!.ok, b!.ok].sort()).toEqual([false, true]);
    expect(ctx.slack.posted).toHaveLength(1);
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "approved", postUncertain: false, resultTs: ctx.slack.posted[0]!.ts });
    // Decline is still open to a held draft.
    const held = await draft();
    ctx.slack.postMessage = async () => {
      throw new SlackApiError("chat.postMessage", "internal_error");
    };
    await draftActions.approveCoachDraftAction(null, form({ id: held }));
    expect(await draftActions.declineCoachDraftAction(null, form({ id: held, reason: "Already posted by hand" }))).toEqual({ ok: true, message: "Declined." });
  });

  it("no kudos channel or no Slack: nothing posted, nothing claimed", async () => {
    const id = await draft();
    ctx.store.settings.kudosChannelId = null;
    expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/Pick the kudos channel in Settings first/);
    ctx.store.settings.kudosChannelId = "C0KUDOS";
    ctx.slack = null;
    expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/Slack isn't connected/);
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "pending", postingClaimedAt: null });
  });

  it("a post whose approval can't be saved is never taken down: tried again once, then held", async () => {
    const id = await draft();
    let tries = 0;
    ctx.store.finishCoachPost = async () => {
      tries += 1;
      throw new Error("database down");
    };
    const r = await draftActions.approveCoachDraftAction(null, form({ id }));
    expect(r).toEqual({ ok: false, message: "The post went out but its approval couldn't be saved. It's in the kudos channel. Reload this page, then say whether it's there." });
    expect(tries).toBe(2);
    expect(ctx.slack!.deletedMessages).toHaveLength(0);
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "pending", postingClaimedAt: null, postUncertain: true });
    // The second try can land.
    const other = await draft();
    const real = MemoryStore.prototype.finishCoachPost;
    let first = true;
    ctx.store.finishCoachPost = async function (this: MemoryStore, input) {
      if (first) {
        first = false;
        return false;
      }
      return real.call(this, input);
    };
    expect(await draftActions.approveCoachDraftAction(null, form({ id: other }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
  });

  it("…a save whose answer was lost is kept (the post stays)", async () => {
    const real = MemoryStore.prototype.finishCoachPost;
    const id = await draft();
    // Saved, but the answer never came back.
    ctx.store.finishCoachPost = async function (this: MemoryStore, input) {
      await real.call(this, input);
      throw new Error("connection reset");
    };
    expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
    expect(ctx.slack!.deletedMessages).toHaveLength(0);
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "approved", resultTs: ctx.slack!.posted[0]!.ts });
  });

  it("an attempt that stalls past its lease before posting never posts (another admin's later post is the only one)", async () => {
    const id = await draft();
    const realGet = ctx.store.getCoachDraft.bind(ctx.store);
    let release!: () => void;
    const paused = new Promise<void>((r) => (release = r));
    let reads = 0;
    // Attempt A stalls on its read after claiming (the action's read, approve's first, then this one).
    ctx.store.getCoachDraft = async (x: string) => {
      reads += 1;
      if (reads === 3) await paused;
      return realGet(x);
    };
    const a = draftActions.approveCoachDraftAction(null, form({ id }));
    await vi.waitFor(() => expect(reads).toBe(3));
    // Six minutes on: A's claim has run out. B finds it held, checks the channel, and posts.
    const later = new Date(Date.now() + 6 * 60_000);
    ctx.store.now = () => later;
    expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/didn't confirm an earlier post/);
    expect(await draftActions.resolveCoachPostAction(null, form({ id, resolution: "not_posted" }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
    expect(ctx.slack!.posted).toHaveLength(1);
    // A resumes: its claim is gone, so it posts nothing and changes nothing.
    release();
    expect((await a)!.message).toBe("This took too long, so nothing was posted. Reload the page and check the draft.");
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(await realGet(id)).toMatchObject({ status: "approved", resultTs: ctx.slack!.posted[0]!.ts });
  });

  it("a GIF post refused only after the lease ran out doesn't fall back to a second post (the claim is checked again first)", async () => {
    const id = await draft({ gifUrl: GIF });
    const real = ctx.slack!.postMessage.bind(ctx.slack!);
    let refuse!: () => void;
    const slow = new Promise<void>((r) => (refuse = r));
    let calls = 0;
    ctx.slack!.postMessage = async (m) => {
      calls += 1;
      if (calls === 1) {
        // A's first send (with the GIF) stalls, then Slack refuses its blocks: nothing was posted.
        await slow;
        throw new SlackApiError("chat.postMessage", "invalid_blocks");
      }
      return real(m);
    };
    const a = draftActions.approveCoachDraftAction(null, form({ id }));
    await vi.waitFor(() => expect(calls).toBe(1));
    // Six minutes on, B finds the draft held, checks the channel and posts it.
    const later = new Date(Date.now() + 6 * 60_000);
    ctx.store.now = () => later;
    vi.useFakeTimers({ now: later, toFake: ["Date"] });
    try {
      expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/didn't confirm an earlier post/);
      expect(await draftActions.resolveCoachPostAction(null, form({ id, resolution: "not_posted" }))).toEqual({ ok: true, message: "Approved and posted in the kudos channel." });
    } finally {
      vi.useRealTimers();
    }
    expect(ctx.slack!.posted).toHaveLength(1);
    // A's refusal arrives: its claim is gone, so no text-only second post.
    refuse();
    expect((await a)!.message).toBe("This took too long, so nothing was posted. Reload the page and check the draft.");
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it("a post whose answer comes back after an admin already marked it \"in the channel\" is kept, not deleted", async () => {
    const id = await draft();
    const real = ctx.slack!.postMessage.bind(ctx.slack!);
    let answer!: () => void;
    const slow = new Promise<void>((r) => (answer = r));
    let sent = false;
    ctx.slack!.postMessage = async (m) => {
      const posted = await real(m);
      sent = true;
      await slow;
      return posted;
    };
    const a = draftActions.approveCoachDraftAction(null, form({ id }));
    await vi.waitFor(() => expect(sent).toBe(true));
    // The lease runs out; an admin sees the post in the channel and says so.
    const later = new Date(Date.now() + 6 * 60_000);
    ctx.store.now = () => later;
    vi.useFakeTimers({ now: later, toFake: ["Date"] });
    try {
      expect(await draftActions.resolveCoachPostAction(null, form({ id, resolution: "posted" }))).toMatchObject({ ok: true });
    } finally {
      vi.useRealTimers();
    }
    answer();
    expect(await a).toEqual({ ok: true, message: "Approved: an admin already found this post in the kudos channel." });
    expect(ctx.slack!.deletedMessages).toHaveLength(0);
    expect(ctx.slack!.posted).toHaveLength(1);
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "approved", postUncertain: true, resultTs: null });
  });

  it("…a save whose outcome can't be read back keeps the post and holds the draft (never deletes a possibly approved post)", async () => {
    const id = await draft();
    const realGet = ctx.store.getCoachDraft.bind(ctx.store);
    let reads = 0;
    ctx.store.finishCoachPost = async () => {
      throw new Error("connection reset");
    };
    ctx.store.getCoachDraft = async (x: string) => {
      reads += 1;
      // The reads before posting work (the action's, then approve's two); the read back after the lost save fails too.
      if (reads > 3) throw new Error("connection reset");
      return realGet(x);
    };
    const r = await draftActions.approveCoachDraftAction(null, form({ id }));
    expect(r!.message).toMatch(/approval couldn't be confirmed\. It's in the kudos channel/);
    expect(ctx.slack!.deletedMessages).toHaveLength(0);
    expect(ctx.slack!.posted).toHaveLength(1);
    ctx.store.getCoachDraft = realGet;
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "pending", postUncertain: true });
  });

  it("a claim left past its lease (the server stopped mid-post, or the hold couldn't be saved) is held: never posted again", async () => {
    const id = await draft();
    const real = ctx.slack!.postMessage.bind(ctx.slack!);
    // Slack took it, its answer was lost, and the hold can't be saved either.
    ctx.slack!.postMessage = async (m) => {
      await real(m);
      throw new SlackApiError("chat.postMessage", "http_504");
    };
    ctx.store.releaseCoachPost = async () => false;
    await draftActions.approveCoachDraftAction(null, form({ id }));
    expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "pending", postUncertain: false, postingClaimedBy: admin.email });
    ctx.slack!.postMessage = real;
    // Within the lease: someone is "posting"; after it: held, and the page asks.
    expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/is posting it right now/);
    const later = new Date(Date.now() + 6 * 60_000);
    ctx.store.now = () => later;
    vi.useFakeTimers({ now: later, toFake: ["Date"] });
    try {
      expect(await html(page(id))).toContain("It isn&#x27;t there: post it now");
      expect((await draftActions.approveCoachDraftAction(null, form({ id })))!.message).toMatch(/didn't confirm an earlier post/);
      expect(await ctx.store.getCoachDraft(id)).toMatchObject({ postUncertain: true, postingClaimedAt: null, lastError: "An earlier post was interrupted. It may be in the kudos channel." });
      expect(ctx.slack!.posted).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("approve a proposal: only marked approved; no ledger rows, no awards given, no Slack; the page links to where it's carried out", async () => {
    const awardId = await ctx.store.saveAward(null, { name: "Hero", emoji: "", description: "", points: 25, budgetCount: null, period: "monthly", active: true, actor: "x@example.com" });
    const before = JSON.stringify({ ledger: ctx.store.ledger.length, grants: ctx.store.awardGrants.length, challenges: ctx.store.challenges.length, settings: ctx.store.settings });
    for (const [kind, extra] of [
      ["giveaway", {}],
      ["incentive", {}],
      ["spot_award", { awardId }],
    ] as const) {
      const id = await draft({ kind, title: `A ${kind}`, body: "Details", suggestedPoints: 500, audiencePersonIds: [member.id], ...extra });
      const p = await html(page(id));
      expect(p).toContain("Approving only marks it approved");
      expect(await draftActions.approveCoachDraftAction(null, form({ id }))).toMatchObject({ ok: true, message: expect.stringContaining("Nothing was given automatically") });
      expect(await ctx.store.getCoachDraft(id)).toMatchObject({ status: "approved", decidedBy: admin.email, resultTs: null });
      const after = await html(page(id));
      expect(after).toContain("Carry it out");
      if (kind === "spot_award") expect(after).toContain('href="/awards/give"');
      else expect(after).toContain('href="/admin/recognition/challenges/new"');
      // A regular admin isn't sent to give points by hand (super admins only).
      expect(after).not.toContain('href="/admin/points?tab=give"');
    }
    expect(JSON.stringify({ ledger: ctx.store.ledger.length, grants: ctx.store.awardGrants.length, challenges: ctx.store.challenges.length, settings: ctx.store.settings })).toBe(before);
    expect(ctx.slack!.posted).toHaveLength(0);
    // A super admin also gets the Points link.
    ctx.user = as(boss.email!);
    const id = await draft({ kind: "giveaway", title: "Raffle", body: "Details" });
    expect(await html(page(id))).toContain('href="/admin/points?tab=give"');
  });
});

describe("the sidebar", () => {
  const links = (h: string) => [...h.slice(h.indexOf('id="app-sidebar"')).matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], m[2]!]);

  it("Recognition → Special dates and Coach drafts, with the waiting drafts' badge (hidden at 0); admins only", async () => {
    ctx.path = "/admin/coach-drafts";
    const none = await html(Header({ email: admin.email, isAdmin: true, points: null, adminAccess: "admin", access: "admin" }));
    const drafts = links(none).find(([href]) => href === "/admin/coach-drafts")!;
    expect(drafts[1]).toBe("Coach drafts");
    expect(links(none).some(([href]) => href === "/admin/special-dates")).toBe(true);
    expect(none).not.toContain("drafts waiting for review");
    for (let i = 0; i < 3; i++) await draft({ body: `Note ${i}` });
    const three = await html(Header({ email: admin.email, isAdmin: true, points: null, adminAccess: "admin", access: "admin" }));
    expect(three).toContain('Coach drafts <span class="nav-badge" aria-hidden="true">3</span><span class="visually-hidden"> (3 drafts waiting for review)</span>');
    expect([...three.matchAll(/aria-current="page"[^>]*>([^<]*)/g)].map((m) => m[1]!.trim())).toEqual(["Coach drafts"]);
    // A rewards manager and a member: no link, no count.
    for (const who of [manager, member]) {
      ctx.user = as(who.email!);
      const h = await html(Header({ email: who.email, isAdmin: false, points: null }));
      expect(h, who.displayName).not.toContain("/admin/coach-drafts");
      expect(h, who.displayName).not.toContain("drafts waiting");
    }
  });
});

describe("Special dates", () => {
  it("built-ins labelled Built-in, sorted by next occurrence; add, edit and delete a custom date; hide and show a built-in", async () => {
    const before = await html(SpecialDatesPage());
    expect(before).toContain("Christmas Day");
    expect(before).toContain("Hanukkah (first day)");
    expect(before).toContain('<span class="pill">Built-in</span>');
    expect(await dateActions.saveSpecialDateAction(null, form({ name: "Founders' day", month: "2", day: "29", recurringYearly: "on", note: "Since 2016" }))).toEqual({ ok: true, message: "Added “Founders' day”." });
    const saved = ctx.store.specialDates.find((d) => d.name === "Founders' day")!;
    expect(saved).toMatchObject({ month: 2, day: 29, year: null, recurringYearly: true, note: "Since 2016", createdBy: admin.email });
    expect(await dateActions.saveSpecialDateAction(null, form({ name: "Bad", month: "2", day: "29", year: "2027" }))).toEqual({ ok: false, message: "2027 has no February 29." });
    expect(await dateActions.saveSpecialDateAction(null, form({ name: "Bad", month: "4", day: "31", recurringYearly: "on" }))).toEqual({ ok: false, message: "That day isn't in that month." });
    expect(await dateActions.saveSpecialDateAction(null, form({ id: saved.id, name: "Founders' day", month: "3", day: "1", year: "2027" }))).toEqual({ ok: true, message: "Saved." });
    expect(ctx.store.specialDates.find((d) => d.id === saved.id)).toMatchObject({ month: 3, day: 1, year: 2027, recurringYearly: false });
    const withCustom = await html(SpecialDatesPage());
    expect(withCustom).toContain("Founders&#x27; day");
    expect(withCustom).toContain('<span class="pill ok">Custom</span>');
    // Hide, then show, a built-in.
    expect(await dateActions.setBuiltinHiddenAction(null, form({ key: "halloween", hidden: "on" }))).toEqual({ ok: true, message: "Halloween is hidden." });
    expect(await html(SpecialDatesPage())).toMatch(/Halloween<\/strong> <span class="pill">Built-in<\/span><span class="pill warn">Hidden<\/span>/);
    expect(await dateActions.setBuiltinHiddenAction(null, form({ key: "halloween" }))).toEqual({ ok: true, message: "Halloween is shown again." });
    expect(ctx.store.specialDates.filter((d) => d.builtinKey === "halloween")).toEqual([expect.objectContaining({ hidden: false })]);
    expect(await dateActions.setBuiltinHiddenAction(null, form({ key: "groundhog_day", hidden: "on" }))).toEqual({ ok: false, message: "That isn't a built-in date." });
    expect(await dateActions.deleteSpecialDateAction(null, form({ id: saved.id }))).toEqual({ ok: true, message: "Deleted." });
    expect(ctx.store.specialDates.some((d) => d.id === saved.id)).toBe(false);
  });
});
