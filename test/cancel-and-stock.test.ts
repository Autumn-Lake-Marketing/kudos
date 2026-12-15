import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  deferred: [] as (() => Promise<void>)[],
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  // As in demo mode: the person matched from the sign-in, checked again by the store.
  cancelOwnRedemption: (redemptionId: string, personId: string) => ctx.store.cancelRedemptionFor({ redemptionId, personId }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { requestRedemptionAction, cancelRedemptionAction } = await import("@/app/prizes/actions");
const adminActions = await import("@/app/admin/points-actions");
const { default: RedemptionPage } = await import("@/app/redemptions/[id]/page");
const { default: FulfillmentPage } = await import("@/app/admin/redemptions/page");
const { handleInteraction } = await import("@/lib/slack/handlers");
const { CANCEL_ACTION_ID } = await import("@/lib/slack/ids");
const { CANCEL_NOT_YOURS_TEXT } = await import("@/lib/redemptions/approvals");
const { redeemablePrizes } = await import("@/lib/slack/redeem");

const ADMIN: SessionUser = { id: "u-admin", email: ADMIN_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MAYA_EMAIL = "maya.cohen@example.com";
const DANIEL_EMAIL = "daniel.levi@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
const flush = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};
const ledger = (id: string) => ctx.store.ledger.filter((e) => e.redemptionId === id).map((e) => e.kind);
const get = (id: string) => ctx.store.redemptions.find((r) => r.id === id)!;

let tee: Prize;

/** Maya checks out the tee (size M) on the site; returns the new redemption id. */
async function checkout(answers: Record<string, string> = { "answer.0": "M" }): Promise<string> {
  ctx.user = as(MAYA_EMAIL);
  ctx.store.now = () => new Date(Date.now() + ctx.store.redemptions.length * 61_000);
  try {
    const result = await requestRedemptionAction(null, form({ requestKey: randomUUID(), prizeId: tee.id, ...answers }));
    throw new Error(`no redirect: ${result?.message}`);
  } catch (error) {
    const m = /^REDIRECT:\/redemptions\/([^?]+)\?placed=1$/.exec((error as Error).message);
    if (!m) throw error;
    return m[1]!;
  } finally {
    ctx.user = ADMIN;
  }
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = ADMIN;
  await ctx.store.setRole(person(DANIEL_EMAIL).id, "admin");
  tee = await ctx.store.savePrize(null, {
    type: "custom",
    category: "apparel",
    name: "Kudos tee (hand-delivered)",
    description: "",
    brand: null,
    pointCost: 100,
    stock: 2,
    isPublished: true,
    sortOrder: 0,
    denominations: [],
    variants: [],
    questions: [
      { label: "Size", choices: ["S", "M", "L"], required: true },
      { label: "Colour", choices: ["Navy", "Grey"], required: false },
    ],
  });
  await ctx.store.adjustPoints({ personId: person(MAYA_EMAIL).id, amount: 1000, reason: "test credit", actor: ADMIN.email! });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("redeem-time questions", () => {
  it("the checkout asks them and saves the answers; a required one is needed", async () => {
    ctx.user = as(MAYA_EMAIL);
    const refused = await requestRedemptionAction(null, form({ requestKey: randomUUID(), prizeId: tee.id }));
    expect(refused).toEqual({ ok: false, message: "Answer “Size”." });
    const id = await checkout({ "answer.0": "L", "answer.1": "Navy" });
    expect(get(id).answers).toEqual([
      { label: "Size", value: "L" },
      { label: "Colour", value: "Navy" },
    ]);
  });

  it("admins see the answers in their Slack DM and in Admin → Redemptions", async () => {
    const id = await checkout({ "answer.0": "S" });
    await flush();
    const dm = ctx.slack.postsTo(person(DANIEL_EMAIL).slackUserId!)[0]!;
    expect(JSON.stringify(dm.blocks)).toContain("Size: S");
    const queue = renderToStaticMarkup(await FulfillmentPage({ searchParams: Promise.resolve({ status: "all" }) }));
    expect(queue).toContain("Size: S");
    expect(get(id).status).toBe("requested");
  });
});

describe("stock", () => {
  it("counts down on request; at 0 it's out of stock on the site and not offered in Slack; a decline gives one back once", async () => {
    const a = await checkout();
    const b = await checkout();
    expect(ctx.store.prizes.find((p) => p.id === tee.id)!.stock).toBe(0);
    ctx.user = as(MAYA_EMAIL);
    // The grid of every reward (All rewards, where the old /prizes grid went).
    const shop = await storePageHtml();
    const card = shop.slice(shop.indexOf("Kudos tee (hand-delivered)") - 600, shop.indexOf("Kudos tee (hand-delivered)") + 600);
    expect(card).toContain("Out of stock");
    expect(redeemablePrizes(await ctx.store.listPrizes()).map((p) => p.id)).not.toContain(tee.id);
    const third = await requestRedemptionAction(null, form({ requestKey: randomUUID(), prizeId: tee.id, "answer.0": "M" }));
    expect(third).toEqual({ ok: false, message: "Sorry, that one just ran out of stock." });

    ctx.user = ADMIN;
    expect(await adminActions.transitionRedemptionAction(null, form({ id: a, to: "declined" }))).toMatchObject({ ok: true });
    // A second decline is refused by the status machine: nothing more goes back.
    expect(await adminActions.transitionRedemptionAction(null, form({ id: a, to: "declined" }))).toMatchObject({ ok: false });
    expect(ctx.store.prizes.find((p) => p.id === tee.id)!.stock).toBe(1);
    expect(ledger(a)).toEqual(["hold", "release"]);
    expect(get(b).status).toBe("requested");
  });
});

describe("a stale Decline on the site (review r1)", () => {
  it("a Decline drawn while it was waiting, clicked after an admin approved it in Slack, changes nothing and says who approved", async () => {
    const id = await checkout();
    await ctx.store.actOnRedemption({ redemptionId: id, action: "approve", actor: DANIEL_EMAIL, actorPersonId: person(DANIEL_EMAIL).id });
    const result = await adminActions.transitionRedemptionAction(null, form({ id, to: "declined", from: "requested" }));
    expect(result).toEqual({ ok: true, message: "Already approved by Daniel Levi. Nothing changed." });
    expect(get(id).status).toBe("approved");
    expect(ledger(id)).toEqual(["hold"]);
    // A stale Approve says the same instead of an error.
    expect(await adminActions.transitionRedemptionAction(null, form({ id, to: "approved", from: "requested" }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Already approved/) });
    // Approved, then declined on purpose: a stale click later doesn't name the approver as the decliner (review r2).
    await adminActions.transitionRedemptionAction(null, form({ id, to: "declined", from: "approved" }));
    expect(await adminActions.transitionRedemptionAction(null, form({ id, to: "declined", from: "requested" }))).toEqual({ ok: true, message: "Already declined. Nothing changed." });
    expect(ledger(id)).toEqual(["hold", "release"]);
  });

  it("declining an approved request on purpose still works, and isn't shown as the approver's decline", async () => {
    const id = await checkout();
    await ctx.store.actOnRedemption({ redemptionId: id, action: "approve", actor: DANIEL_EMAIL, actorPersonId: person(DANIEL_EMAIL).id });
    await flush();
    expect(await adminActions.transitionRedemptionAction(null, form({ id, to: "declined", from: "approved" }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Declined\./) });
    await flush();
    expect(ledger(id)).toEqual(["hold", "release"]);
    const update = JSON.stringify(ctx.slack.updatedMessages.at(-1)!.blocks);
    expect(update).toContain("*Declined* · ");
    expect(update).not.toMatch(/Declined\* by/);
  });
});

describe("the requester cancels on the site", () => {
  it("while it waits: points and stock back once, every admin message says it was cancelled", async () => {
    const id = await checkout();
    await flush();
    expect(ctx.store.prizes.find((p) => p.id === tee.id)!.stock).toBe(1);
    ctx.user = as(MAYA_EMAIL);
    const page = renderToStaticMarkup(await RedemptionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain(">Cancel request</button>");
    expect(await cancelRedemptionAction(null, form({ id }))).toEqual({ ok: true, message: "Cancelled. 100 points are back in your balance." });
    await flush();
    expect(get(id)).toMatchObject({ status: "cancelled", decidedBy: "requester" });
    expect(ledger(id)).toEqual(["hold", "release"]);
    expect(ctx.store.prizes.find((p) => p.id === tee.id)!.stock).toBe(2);
    const update = ctx.slack.updatedMessages.find((u) => u.channel === person(DANIEL_EMAIL).slackUserId);
    expect(JSON.stringify(update!.blocks)).toContain("*Cancelled by the requester*");
    expect(JSON.stringify(update!.blocks)).not.toContain("kudos_redemption_approve");
    // Again: nothing changes.
    expect(await cancelRedemptionAction(null, form({ id }))).toEqual({ ok: false, message: "You already cancelled this request." });
    expect(ledger(id)).toEqual(["hold", "release"]);
    expect(ctx.store.prizes.find((p) => p.id === tee.id)!.stock).toBe(2);
    // No Cancel button once it's cancelled.
    const after = renderToStaticMarkup(await RedemptionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(after).not.toContain(">Cancel request</button>");
    expect(after).toContain("Cancelled");
  });

  it("only their own, and not once it's approved", async () => {
    const id = await checkout();
    ctx.user = as(DANIEL_EMAIL);
    expect(await cancelRedemptionAction(null, form({ id }))).toEqual({ ok: false, message: "Only the person who asked for it can cancel this request." });
    ctx.user = ADMIN;
    await adminActions.transitionRedemptionAction(null, form({ id, to: "approved" }));
    ctx.user = as(MAYA_EMAIL);
    expect(await cancelRedemptionAction(null, form({ id }))).toEqual({
      ok: false,
      message: "An admin already approved this request, so it can't be cancelled here. Ask an admin if you need to change it.",
    });
    expect(get(id).status).toBe("approved");
    expect(ledger(id)).toEqual(["hold"]);
    ctx.user = null;
    expect(await cancelRedemptionAction(null, form({ id }))).toEqual({ ok: false, message: "Please sign in first." });
  });
});

describe("the requester cancels in Slack", () => {
  const click = (userId: string, value: string) =>
    handleInteraction(
      { store: ctx.store, slack: ctx.slack, defer: (task) => void ctx.deferred.push(task) },
      { type: "block_actions", user: { id: userId }, response_url: "https://hooks.slack.com/actions/T/1/x", actions: [{ action_id: CANCEL_ACTION_ID, value }] },
    );

  it("the button on “We got your request” cancels it and turns the DM into the cancelled one, with Redeem another reward", async () => {
    const id = await checkout();
    await flush();
    const dm = ctx.slack.postsTo(person(MAYA_EMAIL).slackUserId!)[0]!;
    expect(JSON.stringify(dm.blocks)).toContain(CANCEL_ACTION_ID);
    expect((await click(person(MAYA_EMAIL).slackUserId!, id)).status).toBe(200);
    await flush();
    expect(get(id).status).toBe("cancelled");
    expect(ledger(id)).toEqual(["hold", "release"]);
    const replaced = ctx.slack.responses.at(-1)!.message;
    expect(replaced.replace_original).toBe(true);
    expect(replaced.text).toMatch(/You cancelled your request/);
    expect(JSON.stringify(replaced.blocks)).toContain("Redeem another reward");
    expect(JSON.stringify(ctx.slack.updatedMessages.at(-1)!.blocks)).toContain("Cancelled by the requester");
  });

  it("with the DM's channel and ts in the click, the DM itself is replaced with chat.update (review r1)", async () => {
    const id = await checkout();
    await flush();
    const dm = ctx.slack.postsTo(person(MAYA_EMAIL).slackUserId!)[0]!;
    await handleInteraction(
      { store: ctx.store, slack: ctx.slack, defer: (task) => void ctx.deferred.push(task) },
      {
        type: "block_actions",
        user: { id: person(MAYA_EMAIL).slackUserId! },
        channel: { id: dm.channel },
        message: { ts: dm.ts },
        response_url: "https://hooks.slack.com/actions/T/1/x",
        actions: [{ action_id: CANCEL_ACTION_ID, value: id }],
      },
    );
    await flush();
    expect(get(id).status).toBe("cancelled");
    const update = ctx.slack.updatedMessages.find((u) => u.channel === dm.channel && u.ts === dm.ts)!;
    expect(update.text).toMatch(/You cancelled your request/);
    expect(JSON.stringify(update.blocks)).not.toContain(CANCEL_ACTION_ID);
  });

  it("someone else's click changes nothing; after approval it says it's too late", async () => {
    const id = await checkout();
    await click(person(DANIEL_EMAIL).slackUserId!, id);
    await flush();
    expect(ctx.slack.responses.at(-1)!.message).toMatchObject({ text: CANCEL_NOT_YOURS_TEXT, replace_original: false });
    expect(get(id).status).toBe("requested");
    await ctx.store.actOnRedemption({ redemptionId: id, action: "approve", actor: ADMIN.email! });
    await click(person(MAYA_EMAIL).slackUserId!, id);
    await flush();
    expect(ctx.slack.responses.at(-1)!.message.text).toMatch(/already approved this request/);
    expect(ledger(id)).toEqual(["hold"]);
  });
});
