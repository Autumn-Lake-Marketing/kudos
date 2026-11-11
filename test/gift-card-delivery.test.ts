import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { AUTO_APPROVER } from "@/lib/redemptions/auto-approve";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  /** false = SLACK_BOT_TOKEN isn't set (getNotificationSlack() returns null). */
  slackOn: true,
  deferred: [] as (() => Promise<void>)[],
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => (ctx.slackOn ? ctx.slack : null),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const actions = await import("@/app/admin/points-actions");
const { requestRedemptionAction } = await import("@/app/prizes/actions");
const { default: FulfillmentPage } = await import("@/app/admin/redemptions/page");

const ADMIN_EMAIL = ADMIN_EMAILS[0]!;
const ADMIN: SessionUser = { id: "u-admin", email: ADMIN_EMAIL, emailVerified: true };
const MAYA_EMAIL = "maya.cohen@example.com";
const MAYA: SessionUser = { id: "u-maya", email: MAYA_EMAIL, emailVerified: true };

let fake: FakeTremendous;
let coffee: Prize;
const logged: string[] = [];

const maya = () => ctx.store.people.find((p) => p.email === MAYA_EMAIL)!;
const get = (id: string) => ctx.store.redemptions.find((r) => r.id === id)!;
const entries = (id: string) => ctx.store.ledger.filter((e) => e.redemptionId === id).map((e) => e.kind);
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
const flush = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};
const queue = async (status = "all") => renderToStaticMarkup(await FulfillmentPage({ searchParams: Promise.resolve({ status }) }));
const dmsToMaya = () => ctx.slack.postsTo(maya().slackUserId!);

function useEnv(env: Record<string, string>) {
  for (const name of ["KUDOS_TREMENDOUS_ENABLED", "KUDOS_TREMENDOUS_API_KEY", "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID", "KUDOS_TREMENDOUS_BASE_URL"]) {
    vi.stubEnv(name, env[name] ?? "");
  }
}

/** Maya checks out (the $25 coffee card by default) and gets the new redemption id; `optionId` null = a prize with no options. */
async function checkout(prizeId = coffee.id, optionId: string | null = coffee.denominations.find((d) => d.valueCents === 2500)!.id): Promise<string> {
  ctx.user = MAYA;
  try {
    await requestRedemptionAction(null, form({ prizeId, ...(optionId ? { optionId } : {}) }));
  } catch (error) {
    const m = /^REDIRECT:\/redemptions\/([^?]+)\?placed=1$/.exec((error as Error).message);
    if (!m) throw error;
    ctx.user = ADMIN;
    return m[1]!;
  }
  throw new Error("checkout didn't redirect");
}

/** An approved $25 coffee card for Maya (admin path). */
async function approvedGiftCard(): Promise<string> {
  const denom = coffee.denominations.find((d) => d.valueCents === 2500)!;
  const r = await ctx.store.requestRedemption({ personId: maya().id, prizeId: coffee.id, denominationId: denom.id, variantId: null, shipping: null });
  await ctx.store.transitionRedemption({ redemptionId: r.id, to: "approved", actor: ADMIN_EMAIL });
  return r.id;
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.slackOn = true;
  ctx.deferred = [];
  ctx.user = ADMIN;
  const card = ctx.store.prizes.find((p) => p.type === "gift_card")!;
  await ctx.store.savePrize(card.id, {
    ...card,
    denominations: card.denominations.map((d) => ({ id: d.id, valueCents: d.valueCents, pointCost: d.pointCost, isActive: d.isActive, tremendousProductId: "FAKECOFFEE1" })),
    variants: [],
  });
  coffee = ctx.store.prizes.find((p) => p.id === card.id)!;
  await ctx.store.adjustPoints({ personId: maya().id, amount: 5000, reason: "test credit", actor: ADMIN_EMAIL });
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  useEnv({});
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  }
});

afterEach(() => {
  // Gift-card links never reach a log line.
  expect(logged.join("\n")).not.toMatch(/FAKELINK|rewards\/redeem/);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("redemption buttons", () => {
  it("say just “Approve” and “Decline (return points)”", async () => {
    const page = await queue("open");
    expect(page).toContain(">Approve</button>");
    expect(page).toContain(">Decline (return points)</button>");
    expect(page).not.toMatch(/keeps the hold|Decline \(returns/);
  });

  it("approving says what happens to the points in plain words", async () => {
    const r = ctx.store.redemptions.find((x) => x.status === "requested")!;
    expect(await actions.transitionRedemptionAction(null, form({ id: r.id, to: "approved" }))).toEqual({
      ok: true,
      message: "Approved. Their points are set aside until it's ordered. They'll get a Slack DM.",
    });
  });
});

describe("Tremendous gift cards deliver themselves once the link is DMed", () => {
  beforeEach(() => useEnv(TREMENDOUS_ON));

  it("can't DM (not linked to Slack): stays shipped with the reason, then “Send the link” delivers it", async () => {
    const id = await approvedGiftCard();
    const slackId = maya().slackUserId!;
    maya().slackUserId = null;
    const result = await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    expect(result).toMatchObject({ ok: true, message: expect.stringMatching(/link was saved, but it couldn't be sent: they aren't linked to Slack, so Kudos can't DM it\. Use “Send the link” to try again/) });
    expect(get(id)).toMatchObject({ status: "shipped", providerStatus: "placed" });
    expect(entries(id)).toEqual(["hold", "spend"]);

    // The queue keeps it visible with the reason and the actions.
    const page = await queue("shipped");
    expect(page).toContain("The gift card link is saved, but Kudos hasn&#x27;t confirmed it reached them in Slack: they aren&#x27;t linked to Slack");
    expect(page).toContain(">Send the link</button>");
    expect(page).toContain(">Mark delivered</button>");
    expect(page).not.toContain("Gift card link sent ✓");

    // Still can't: a clear error, nothing changes.
    expect(await actions.sendGiftCardLinkAction(null, form({ id }))).toEqual({ ok: false, message: "Couldn't send the link: they aren't linked to Slack, so Kudos can't DM it." });
    maya().slackUserId = slackId;
    expect(await actions.sendGiftCardLinkAction(null, form({ id }))).toEqual({ ok: true, message: "The gift card link was sent to them in a Slack DM, so it's marked delivered." });
    expect(get(id).status).toBe("delivered");
    expect(dmsToMaya()).toHaveLength(1);
    expect(JSON.stringify(dmsToMaya()[0]!.blocks)).toMatch(/FAKELINK-[^|]+\|Open your gift card>/);
    expect(dmsToMaya()[0]!.text).not.toContain("FAKELINK");
    // Delivered: nothing more to send, and no second purchase anywhere along the way.
    expect(await actions.sendGiftCardLinkAction(null, form({ id }))).toMatchObject({ ok: false });
    expect(fake.purchases).toBe(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
  });

  it("Slack refuses the DM: stays shipped; a retry that goes through delivers it (one DM)", async () => {
    const id = await approvedGiftCard();
    ctx.slack.failPostsTo.add(maya().slackUserId!);
    const result = await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining("it couldn't be sent: Slack didn't take the message.") });
    expect(get(id).status).toBe("shipped");
    // The failed DM released its claim, so it can be sent again straight away.
    expect(get(id).linkDmAt).toBeNull();
    expect(await queue("shipped")).toContain("Kudos hasn&#x27;t confirmed it reached them in Slack. Send it again");
    ctx.slack.failPostsTo.clear();
    await actions.sendGiftCardLinkAction(null, form({ id }));
    expect(get(id).status).toBe("delivered");
    expect(dmsToMaya()).toHaveLength(1);
    await flush();
    expect(dmsToMaya()).toHaveLength(1);
  });

  it("Slack isn't connected: says so; “Mark delivered” still works once they have it some other way", async () => {
    ctx.slackOn = false;
    const id = await approvedGiftCard();
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }))).toMatchObject({ message: expect.stringContaining("Slack isn't connected (SLACK_BOT_TOKEN isn't set)") });
    expect(await queue("shipped")).toContain("Slack isn&#x27;t connected");
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "delivered" }))).toMatchObject({ ok: true, message: "Marked delivered." });
    expect(get(id).status).toBe("delivered");
  });

  it("two “Send the link” clicks at once send one DM; the other says it's already being sent", async () => {
    const id = await approvedGiftCard();
    maya().slackUserId = null;
    await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    maya().slackUserId = "U0SEED99";
    const [a, b] = await Promise.all([actions.sendGiftCardLinkAction(null, form({ id })), actions.sendGiftCardLinkAction(null, form({ id }))]);
    expect([a, b]).toContainEqual({ ok: true, message: "The gift card link was sent to them in a Slack DM, so it's marked delivered." });
    expect([a, b]).toContainEqual({ ok: false, message: "The link is already being sent (another click got there first); refresh in a moment." });
    expect(dmsToMaya()).toHaveLength(1);
    expect(get(id).status).toBe("delivered");
  });

  it("if the DM went out but marking it delivered failed, the claim stays (no resend for a while) and the queue says it was sent", async () => {
    const id = await approvedGiftCard();
    maya().slackUserId = null;
    await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    maya().slackUserId = "U0SEED99";
    const real = ctx.store.transitionRedemption.bind(ctx.store);
    vi.spyOn(ctx.store, "transitionRedemption").mockImplementationOnce(async () => {
      throw new Error("update redemption: connection reset");
    });
    expect(await actions.sendGiftCardLinkAction(null, form({ id }))).toEqual({
      ok: true,
      message: "The gift card link was sent to them in a Slack DM, but Kudos couldn't mark it delivered; use “Mark delivered”.",
    });
    vi.mocked(ctx.store.transitionRedemption).mockImplementation(real);
    expect(get(id)).toMatchObject({ status: "shipped", linkDmAt: expect.any(Date) });
    expect(await queue("shipped")).toMatch(/Kudos sent \(or started sending\) the gift card link at [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M, but it isn&#x27;t marked delivered yet/);
    expect(await actions.sendGiftCardLinkAction(null, form({ id }))).toMatchObject({ ok: false, message: expect.stringContaining("already being sent") });
    expect(dmsToMaya()).toHaveLength(1);
    // Two minutes on, the claim is stale and it can be sent again.
    get(id).linkDmAt = new Date(Date.now() - 3 * 60_000);
    expect(await actions.sendGiftCardLinkAction(null, form({ id }))).toMatchObject({ ok: true });
    expect(get(id).status).toBe("delivered");
    expect(dmsToMaya()).toHaveLength(2);
  });

  it("two “Check Tremendous” clicks at once finish the same order once, with no false “couldn't save it”", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    fake.setStatus(fake.orders[0]!.id, "EXECUTED");
    const results = await Promise.all([actions.checkVendorOrderAction(null, form({ id })), actions.checkVendorOrderAction(null, form({ id }))]);
    for (const r of results) {
      expect(r).toMatchObject({ ok: true });
      expect(r!.message).not.toMatch(/couldn't save it/);
    }
    expect(get(id).status).toBe("delivered");
    expect(fake.purchases).toBe(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(dmsToMaya()).toHaveLength(1);
  });

  it("a card shipped before this change (no claim recorded) reads as unconfirmed, not as failed", async () => {
    const id = await approvedGiftCard();
    ctx.slackOn = false;
    await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    ctx.slackOn = true;
    const page = await queue("shipped");
    expect(page).toContain("Kudos hasn&#x27;t confirmed it reached them in Slack. Send it again, or mark it delivered if they already have it.");
    expect(page).not.toContain("hasn&#x27;t reached them yet");
  });

  it("only offers “Send the link” for a Tremendous card whose link is saved", async () => {
    const r = ctx.store.redemptions.find((x) => x.status === "requested")!;
    expect(await actions.sendGiftCardLinkAction(null, form({ id: r.id }))).toMatchObject({ ok: false, message: expect.stringMatching(/^Only a Tremendous gift card/) });
    ctx.user = MAYA;
    await expect(actions.sendGiftCardLinkAction(null, form({ id: r.id }))).rejects.toThrow(/not_allowlisted/);
  });
});

describe("pasted gift card codes (Tremendous off) keep the manual steps", () => {
  it("“Send the code” marks it shipped; the admin marks it delivered", async () => {
    const id = await approvedGiftCard();
    await actions.transitionRedemptionAction(null, form({ id, to: "ordered", providerRef: "RECEIPT-1" }));
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "shipped", giftCardCode: "TEST-CODE-4242" }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Code saved/) });
    expect(get(id).status).toBe("shipped");
    const page = await queue("shipped");
    expect(page).toContain("Gift card code sent ✓");
    expect(page).not.toContain(">Send the link</button>");
    await actions.transitionRedemptionAction(null, form({ id, to: "delivered" }));
    expect(get(id).status).toBe("delivered");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("auto-approve gift cards", () => {
  it("is off by default: with Tremendous on, a request still waits for an admin and nothing is bought", async () => {
    useEnv(TREMENDOUS_ON);
    const id = await checkout();
    await flush();
    expect(get(id).status).toBe("requested");
    expect(fake.calls).toHaveLength(0);
  });

  it("on, with Tremendous on: approved, ordered once (external_id = redemption id), link DMed and delivered; still listed for admins", async () => {
    useEnv(TREMENDOUS_ON);
    ctx.store.settings.giftCardApproval = "auto";
    ctx.store.settings.fulfillmentChannelId = "C0FULFIL";
    const id = await checkout();
    expect(get(id).status).toBe("requested");
    await flush();
    expect(get(id)).toMatchObject({ status: "delivered", provider: "tremendous", providerStatus: "placed" });
    expect(fake.purchases).toBe(1);
    expect(fake.calls[0]!.body).toMatchObject({ external_id: id, reward: { products: ["FAKECOFFEE1"], value: { denomination: 25 }, delivery: { method: "LINK" } } });
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(ctx.store.ledger.find((e) => e.redemptionId === id && e.kind === "spend")!.createdBy).toBe(AUTO_APPROVER);
    // One DM to Maya, with the link; the admins' notice says it was auto-approved (and has no link).
    expect(dmsToMaya()).toHaveLength(1);
    expect(JSON.stringify(dmsToMaya()[0]!.blocks)).toContain("Open your gift card");
    const notice = ctx.slack.postsTo("C0FULFIL");
    expect(notice).toHaveLength(1);
    expect(JSON.stringify(notice[0]!.blocks)).toContain("Auto-approved: ordered from Tremendous and the gift card link was sent to them.");
    expect(JSON.stringify(notice[0]!.blocks)).not.toContain("FAKELINK");
    // A record in the queue, with nothing left to do.
    const page = await queue("delivered");
    expect(page).toContain("Gift card link sent ✓");
    expect(page).toContain("auto-approve is on");
  });

  it("on, but Tremendous is off: never tries to order; it waits for manual approval and admins are told why", async () => {
    ctx.store.settings.giftCardApproval = "auto";
    ctx.store.settings.fulfillmentChannelId = "C0FULFIL";
    const id = await checkout();
    await flush();
    expect(get(id).status).toBe("requested");
    expect(entries(id)).toEqual(["hold"]);
    expect(fake.calls).toHaveLength(0);
    expect(JSON.stringify(ctx.slack.postsTo("C0FULFIL")[0]!.blocks)).toContain("Tremendous ordering is off, so gift cards wait for manual approval");
    expect(await queue("open")).toContain("Auto-approve is on, but Tremendous ordering is off, so gift cards wait for manual approval.");
  });

  it("a refused order stays approved with the hold kept and the reason recorded; they're told it's approved; an admin retries once", async () => {
    useEnv(TREMENDOUS_ON);
    ctx.store.settings.giftCardApproval = "auto";
    ctx.store.settings.fulfillmentChannelId = "C0FULFIL";
    fake.failNext(/^POST \/orders$/, 402);
    const id = await checkout();
    await flush();
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "failed", providerMessage: expect.stringMatching(/enough funds/) });
    // The admins' notice is sent after the attempt and says what happened.
    expect(JSON.stringify(ctx.slack.postsTo("C0FULFIL")[0]!.blocks)).toMatch(/Auto-approved, but the Tremendous order didn't go through \(.*enough funds.*\)\. Retry or decline it in the queue\./);
    expect(entries(id)).toEqual(["hold"]);
    expect(dmsToMaya().at(-1)!.text).toMatch(/was approved/);
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }))).toMatchObject({ ok: true });
    expect(get(id).status).toBe("delivered");
    expect(fake.purchases).toBe(1);
  });

  it("an order waiting at Tremendous isn't spent and can't be declined until it's checked (the vendor guard)", async () => {
    useEnv(TREMENDOUS_ON);
    ctx.store.settings.giftCardApproval = "auto";
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await checkout();
    await flush();
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    expect(entries(id)).toEqual(["hold"]);
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "declined" }))).toMatchObject({ ok: false, message: expect.stringMatching(/can't be declined yet/) });
    fake.setStatus(fake.orders[0]!.id, "EXECUTED");
    await actions.checkVendorOrderAction(null, form({ id }));
    expect(get(id).status).toBe("delivered");
    expect(fake.purchases).toBe(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
  });

  it("if auto-approve can't approve it (an admin got there first), the notice says so instead of claiming it's handled", async () => {
    useEnv(TREMENDOUS_ON);
    ctx.store.settings.giftCardApproval = "auto";
    ctx.store.settings.fulfillmentChannelId = "C0FULFIL";
    const id = await checkout();
    await ctx.store.transitionRedemption({ redemptionId: id, to: "approved", actor: ADMIN_EMAIL });
    await flush();
    expect(JSON.stringify(ctx.slack.postsTo("C0FULFIL")[0]!.blocks)).toContain("An admin picked this one up before auto-approve could");
    expect(fake.calls).toHaveLength(0);
  });

  it("checkout never fails after the request is saved, even if the approval setting can't be read (it's then manual)", async () => {
    useEnv(TREMENDOUS_ON);
    ctx.store.settings.giftCardApproval = "auto";
    vi.spyOn(ctx.store, "getSettings").mockRejectedValueOnce(new Error("get settings: timeout"));
    const before = ctx.store.redemptions.length;
    const id = await checkout();
    await flush();
    expect(get(id).status).toBe("requested");
    expect(ctx.store.redemptions).toHaveLength(before + 1);
    expect(fake.calls).toHaveLength(0);
  });

  it("other prize types always wait for an admin", async () => {
    useEnv(TREMENDOUS_ON);
    ctx.store.settings.giftCardApproval = "auto";
    const pto = ctx.store.prizes.find((p) => p.type === "custom" && p.isPublished && !p.isArchived && p.stock === null)!;
    const id = await checkout(pto.id, null);
    await flush();
    expect(get(id).status).toBe("requested");
    expect(fake.calls).toHaveLength(0);
  });
});
