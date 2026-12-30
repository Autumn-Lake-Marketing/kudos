import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { checkVendorOrder, fulfil, type FulfilInput } from "@/lib/fulfillment/fulfil";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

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
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const actions = await import("@/app/admin/points-actions");
const { GET: exportRedemptions } = await import("@/app/admin/export/redemptions/route");
const { GET: exportLedger } = await import("@/app/admin/export/ledger/route");
const { statusDm } = await import("@/lib/redemptions/notify");
const { clearCatalogCache } = await import("@/lib/fulfillment/tremendous/catalog");

const ADMIN_EMAIL = PLACEHOLDER_OWNER_EMAILS[0]!;
const ADMIN: SessionUser = { id: "u-admin", email: ADMIN_EMAIL, emailVerified: true };
const OFF = {};

let fake: FakeTremendous;
let coffee: Prize;
let requesterId: string;
const logged: string[] = [];

const step = (redemptionId: string, to: FulfilInput["to"], extra: Partial<FulfilInput> = {}): FulfilInput => ({
  redemptionId,
  to,
  actor: ADMIN_EMAIL,
  note: null,
  trackingUrl: null,
  giftCardCode: null,
  providerRef: null,
  ...extra,
});
const get = (id: string) => ctx.store.redemptions.find((r) => r.id === id)!;
const entries = (id: string) => ctx.store.ledger.filter((e) => e.redemptionId === id).map((e) => e.kind);
const posts = (kind: "POST" | "GET", path: RegExp) => fake.calls.filter((c) => c.method === kind && path.test(c.path)).length;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
const flush = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};

/** A $25 coffee gift card request, approved and waiting to be ordered. */
async function approvedGiftCard(valueCents = 2500): Promise<string> {
  const denom = coffee.denominations.find((d) => d.valueCents === valueCents)!;
  const r = await ctx.store.requestRedemption({ personId: requesterId, prizeId: coffee.id, denominationId: denom.id, variantId: null, shipping: null });
  await ctx.store.transitionRedemption({ redemptionId: r.id, to: "approved", actor: ADMIN_EMAIL });
  return r.id;
}

function useEnv(env: Record<string, string>) {
  for (const name of ["KUDOS_TREMENDOUS_ENABLED", "KUDOS_TREMENDOUS_API_KEY", "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID", "KUDOS_TREMENDOUS_BASE_URL"]) {
    vi.stubEnv(name, env[name] ?? "");
  }
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = ADMIN;
  // The admin maps every amount of the example coffee card to a (fake) Tremendous product.
  const card = ctx.store.prizes.find((p) => p.type === "gift_card")!;
  await ctx.store.savePrize(card.id, {
    ...card,
    denominations: card.denominations.map((d) => ({ id: d.id, valueCents: d.valueCents, pointCost: d.pointCost, isActive: d.isActive, tremendousProductId: "FAKECOFFEE1" })),
    variants: [],
  });
  coffee = ctx.store.prizes.find((p) => p.id === card.id)!;
  const person = ctx.store.people.find((p) => p.isActive && !p.isBot)!;
  requesterId = person.id;
  await ctx.store.adjustPoints({ personId: requesterId, amount: 5000, reason: "test credit", actor: ADMIN_EMAIL });

  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  clearCatalogCache();
  useEnv(OFF);
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map((a) => (a instanceof Error ? `${a.name} ${a.message}` : String(a))).join(" ")));
  }
});

afterEach(() => {
  // Gift-card links never reach a log line.
  expect(logged.join("\n")).not.toMatch(/FAKELINK|rewards\/redeem/);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Tremendous off (the default)", () => {
  it("gift cards are ordered by hand; nothing is sent to Tremendous and no vendor state is recorded", async () => {
    const id = await approvedGiftCard();
    await fulfil(ctx.store, step(id, "ordered", { providerRef: "RECEIPT-1" }), OFF);
    await fulfil(ctx.store, step(id, "shipped", { giftCardCode: "TEST-CODE-7777" }), OFF);
    expect(get(id)).toMatchObject({ status: "shipped", provider: "manual", providerRef: "RECEIPT-1", providerStatus: null, providerMessage: null });
    expect(await ctx.store.getGiftCardCode(id)).toBe("TEST-CODE-7777");
    expect(fake.calls).toHaveLength(0);
  });

  it("the queue actions behave as before (no catalog either)", async () => {
    const id = await approvedGiftCard();
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Marked ordered/) });
    expect(await actions.setPrizeProductAction(null, form({ productId: "FAKEBOOKS01", prizeId: coffee.id }))).toMatchObject({ ok: false, message: expect.stringMatching(/Turn on Tremendous/) });
    expect(await actions.refreshTremendousCatalogAction(null, form({}))).toMatchObject({ ok: false, message: expect.stringMatching(/Turn on Tremendous/) });
    await expect(actions.checkVendorOrderAction(null, form({ id }))).resolves.toMatchObject({ ok: false });
    expect(fake.calls).toHaveLength(0);
  });
});

describe("Tremendous on: success", () => {
  it("one idempotent order: approved → ordered (one spend) → shipped with the link saved as the code", async () => {
    const id = await approvedGiftCard();
    const done = await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    expect(done).toMatchObject({ status: "shipped", provider: "tremendous", providerStatus: "placed", providerRef: fake.orders[0]!.id, providerMessage: null });
    expect(fake.calls[0]!.body).toMatchObject({ external_id: id, reward: { products: ["FAKECOFFEE1"], value: { denomination: 25, currency_code: "USD" }, delivery: { method: "LINK" } } });
    expect(await ctx.store.getGiftCardCode(id)).toMatch(/^https:\/\/testflight\.tremendous\.com\/rewards\/redeem\/FAKELINK-/);
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(fake.purchases).toBe(1);

    // A second click is refused by the status machine before any HTTP call.
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/Cannot move a redemption from shipped to ordered/);
    expect(fake.calls).toHaveLength(1);
    // Delivered is a plain step (no vendor call).
    await fulfil(ctx.store, step(id, "delivered"), TREMENDOUS_ON);
    expect(get(id).status).toBe("delivered");
    expect(fake.calls).toHaveLength(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
  });

  it("the admin action orders it, DMs the requester the link (never in the alert text) and marks it delivered", async () => {
    useEnv(TREMENDOUS_ON);
    const id = await approvedGiftCard();
    const result = await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    expect(result).toEqual({
      ok: true,
      message: `Ordered from Tremendous (order ${fake.orders[0]!.id}). 250 points are now spent and the gift card link was sent to them in a Slack DM, so it's marked delivered.`,
    });
    expect(JSON.stringify(result)).not.toContain("FAKELINK");
    // Delivered as soon as the DM went out: nothing for the admin to mark.
    expect(get(id)).toMatchObject({ status: "delivered", providerStatus: "placed" });
    expect(entries(id)).toEqual(["hold", "spend"]);
    await flush();
    const requester = ctx.store.people.find((p) => p.id === requesterId)!;
    expect(ctx.slack.posted).toHaveLength(1);
    const dm = ctx.slack.posted[0]!;
    expect(dm.channel).toBe(requester.slackUserId);
    expect(dm.text).not.toContain("FAKELINK");
    expect(JSON.stringify(dm.blocks)).toMatch(/<https:\/\/testflight\.tremendous\.com\/rewards\/redeem\/FAKELINK-[^|]+\|Open your gift card>/);
    expect(JSON.stringify(dm.blocks)).toContain("Keep this link private");

    // It's delivered now: no decline (fix mistakes with an adjustment), and exports never carry the link.
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "declined" }))).toMatchObject({
      ok: false,
      message: "Cannot decline once the order is placed (it is delivered); use a manual points adjustment instead.",
    });
    for (const csv of [await (await exportRedemptions()).text(), await (await exportLedger()).text()]) {
      expect(csv).not.toMatch(/FAKELINK|rewards\/redeem/);
    }
    // No second "delivered" step, and the link was sent exactly once.
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "delivered" }))).toMatchObject({ ok: false });
    await flush();
    expect(ctx.slack.posted).toHaveLength(1);
  });

  it("the DM shows a link as a link and a pasted code as a code", () => {
    const r = { ...ctx.store.redemptions[0]!, status: "shipped" as const, prizeName: "Coffee gift card", optionLabel: "$25", trackingUrl: null };
    const asLink = statusDm(r, "https://testflight.tremendous.com/rewards/redeem/FAKELINK-ABC");
    expect(JSON.stringify(asLink.blocks)).toContain("<https://testflight.tremendous.com/rewards/redeem/FAKELINK-ABC|Open your gift card>");
    expect(asLink.text).not.toContain("FAKELINK");
    const asCode = statusDm(r, "TEST-CODE-1234");
    expect(JSON.stringify(asCode.blocks)).toContain("*Your gift card code:* `TEST-CODE-1234`");
    // Anything that isn't a clean https link is shown as text, never as a Slack link.
    expect(JSON.stringify(statusDm(r, "http://example.com/x").blocks)).toContain("*Your gift card code:*");
    expect(JSON.stringify(statusDm(r, "https://example.com/a|b").blocks)).toContain("*Your gift card code:*");
  });

  it("finishes the link step on its own if saving it was interrupted ('Send the link'), without buying again", async () => {
    const id = await approvedGiftCard();
    const real = ctx.store.transitionRedemption.bind(ctx.store);
    const spy = vi.spyOn(ctx.store, "transitionRedemption").mockImplementationOnce(real).mockImplementationOnce(async () => {
      throw new Error("update redemption: connection reset");
    });
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(
      /Tremendous completed order ORD\d+, but Kudos couldn't save it \(update redemption: connection reset\)\. Nothing will be bought twice/,
    );
    spy.mockRestore();
    expect(get(id)).toMatchObject({ status: "ordered", providerStatus: "placed" });
    expect(await ctx.store.getGiftCardCode(id)).toBeNull();

    useEnv(TREMENDOUS_ON);
    expect(await actions.transitionRedemptionAction(null, form({ id, to: "shipped" }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Link saved and sent/) });
    expect(get(id).status).toBe("delivered");
    expect(await ctx.store.getGiftCardCode(id)).toMatch(/FAKELINK-/);
    expect(fake.purchases).toBe(1);
    expect(posts("POST", /^\/orders$/)).toBe(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
  });
});

describe("Tremendous on: failures stay approved, keep the hold, and retry safely", () => {
  it("a refusal (402) is recorded with its reason; a retry later buys exactly once", async () => {
    useEnv(TREMENDOUS_ON);
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, 402);
    const failed = await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    expect(failed).toEqual({ ok: false, message: expect.stringMatching(/doesn't have enough funds to place the gift card order \(402\)\. Add funds, then retry/) });
    expect(get(id)).toMatchObject({ status: "approved", provider: "tremendous", providerStatus: "failed", providerMessage: expect.stringMatching(/enough funds/) });
    expect(entries(id)).toEqual(["hold"]);
    await flush();
    expect(ctx.slack.posted).toHaveLength(0);

    const retried = await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    expect(retried).toMatchObject({ ok: true, message: expect.stringMatching(/^Ordered from Tremendous/) });
    expect(get(id)).toMatchObject({ status: "delivered", providerStatus: "placed", providerMessage: null });
    expect(fake.purchases).toBe(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
  });

  it("a definite failure can be declined (points come back); nothing was bought", async () => {
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, 422);
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/rejected the request/);
    await fulfil(ctx.store, step(id, "declined", { note: "Out of budget" }), TREMENDOUS_ON);
    expect(get(id).status).toBe("declined");
    expect(entries(id).sort()).toEqual(["hold", "release"]);
    expect(fake.purchases).toBe(0);
  });

  it("an amount with no product mapped fails clearly with no HTTP call, then works once it's mapped", async () => {
    // Unmapped when requested (a request keeps the product it was asked for, review F13).
    const amount = coffee.denominations.find((d) => d.valueCents === 2500)!;
    amount.tremendousProductId = null;
    const id = await approvedGiftCard();
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/isn't linked to a Tremendous product yet/);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "failed", providerMessage: expect.stringMatching(/isn't linked/) });
    expect(fake.calls).toHaveLength(0);
    coffee.denominations.find((d) => d.id === get(id).denominationId)!.tremendousProductId = "FAKECOFFEE1";
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    expect(get(id).status).toBe("shipped");
    expect(fake.purchases).toBe(1);
  });

  it("a timeout is 'not confirmed': no decline or second order until it's checked; checking finds the order Tremendous made", async () => {
    useEnv(TREMENDOUS_ON);
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, "timeout", { afterHandling: true });
    const result = await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/^Not confirmed yet: Tremendous didn't answer within 15 seconds.*Use “Check Tremendous”/) });
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    expect(entries(id)).toEqual(["hold"]);

    expect(await actions.transitionRedemptionAction(null, form({ id, to: "declined" }))).toMatchObject({
      ok: false,
      message: "A Tremendous order is open for this redemption, so it can't be declined yet. Check its status first.",
    });
    const checked = await actions.checkVendorOrderAction(null, form({ id }));
    expect(checked).toMatchObject({ ok: true, message: expect.stringMatching(/^Ordered from Tremendous/) });
    expect(get(id).status).toBe("delivered");
    expect(fake.purchases).toBe(1);
    expect(posts("POST", /^\/orders$/)).toBe(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
    await flush();
    expect(ctx.slack.posted).toHaveLength(1);
  });

  it("an unconfirmed order that never reached Tremendous can be sent again (never a decline: it may exist elsewhere)", async () => {
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, "network");
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/Couldn't reach Tremendous/);
    expect(get(id).providerStatus).toBe("pending");
    // Moments later, "no such order" isn't proof yet: it stays pending (no decline), and checking
    // again doesn't restart the wait.
    const sentAt = get(id).providerUpdatedAt;
    await expect(checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON)).rejects.toThrow(/doesn't show this order yet/);
    expect(get(id)).toMatchObject({ providerStatus: "pending", providerUpdatedAt: sentAt, providerMessage: expect.stringMatching(/^Not confirmed yet: Couldn't reach Tremendous/) });
    await expect(fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON)).rejects.toThrow(/can't be declined yet/);
    get(id).providerUpdatedAt = new Date(Date.now() - 3 * 60_000);
    // F3: "no such order" isn't proof nothing was bought (another account or base URL may have
    // it), so it stays pending: no decline, no points back.
    await expect(checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON)).rejects.toThrow(/has no order for this request with this API key/);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    await expect(fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON)).rejects.toThrow(/can't be declined yet/);
    expect(entries(id)).toEqual(["hold"]);
    // Sending it again is safe (same external_id): it's bought once and delivered.
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    expect(get(id).status).toBe("shipped");
    expect(fake.purchases).toBe(1);
    expect(entries(id)).toEqual(["hold", "spend"]);
  });
});

describe("Tremendous on: orders waiting for approval", () => {
  it("records the order id and keeps the hold; ordering again only checks; once approved it's spent once and sent", async () => {
    useEnv(TREMENDOUS_ON);
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    const first = await actions.transitionRedemptionAction(null, form({ id, to: "ordered" }));
    const orderId = fake.orders[0]!.id;
    expect(first).toEqual({ ok: true, message: "Waiting in Tremendous: PENDING APPROVAL. Nothing is spent until it's done. The points stay on hold." });
    expect(get(id)).toMatchObject({ status: "approved", provider: "tremendous", providerStatus: "pending", providerRef: orderId });
    expect(entries(id)).toEqual(["hold"]);
    await flush();
    expect(ctx.slack.posted).toHaveLength(0);

    // Neither a decline nor a hand-placed order can slip in while it's waiting.
    await expect(fulfil(ctx.store, step(id, "declined"), OFF)).rejects.toThrow(/can't be declined yet/);
    await expect(fulfil(ctx.store, step(id, "ordered", { providerRef: "BY-HAND" }), OFF)).rejects.toThrow(/still pending/);
    // Ordering again just looks it up (GET), never POSTs a second order.
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    expect(posts("POST", /^\/orders$/)).toBe(1);
    expect(posts("GET", /^\/orders\//)).toBe(1);

    fake.setStatus(orderId, "EXECUTED");
    expect(await actions.checkVendorOrderAction(null, form({ id }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Ordered from Tremendous \(order ORD/) });
    expect(get(id)).toMatchObject({ status: "delivered", providerStatus: "placed" });
    expect(await ctx.store.getGiftCardCode(id)).toMatch(/FAKELINK-/);
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(posts("POST", /^\/orders$/)).toBe(1);
    await flush();
    expect(ctx.slack.posted).toHaveLength(1);
  });

  it("an order canceled in Tremendous becomes a failure that isn't retried (Tremendous wouldn't take it), and can be declined", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    fake.setStatus(fake.orders[0]!.id, "CANCELED");
    await expect(checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON)).rejects.toThrow(/as canceled, so no gift card was delivered/);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "failed", providerRef: fake.orders[0]!.id });
    const calls = fake.calls.length;
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/won't take a second order for the same request\. Decline it/);
    expect(fake.calls).toHaveLength(calls);
    await fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON);
    expect(entries(id).sort()).toEqual(["hold", "release"]);
  });

  it("an order completed in Tremendous whose link can't be fetched is still marked ordered (one spend) and can't be declined", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    fake.setStatus(fake.orders[0]!.id, "EXECUTED");
    fake.failNext(/generate_link$/, 403);
    await checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON);
    expect(get(id)).toMatchObject({ status: "ordered", providerStatus: "placed", providerMessage: expect.stringMatching(/Couldn't get the gift card link yet/) });
    expect(entries(id)).toEqual(["hold", "spend"]);
    await expect(fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON)).rejects.toThrow(/Cannot decline once the order is placed/);
    // "Send the link" failing again keeps it placed; then it works.
    fake.failNext(/generate_link$/, 429);
    await expect(fulfil(ctx.store, step(id, "shipped"), TREMENDOUS_ON)).rejects.toThrow(/Couldn't get the gift card link yet/);
    expect(get(id)).toMatchObject({ status: "ordered", providerStatus: "placed" });
    await fulfil(ctx.store, step(id, "shipped"), TREMENDOUS_ON);
    expect(get(id).status).toBe("shipped");
    expect(await ctx.store.getGiftCardCode(id)).toMatch(/FAKELINK-/);
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(fake.purchases).toBe(1);
  });

  it("once Tremendous completed it, a later error never turns it back into a failure that could be declined", async () => {
    const id = await approvedGiftCard();
    // Completed at Tremendous, but saving "ordered" hit a database hiccup.
    const real = ctx.store.transitionRedemption.bind(ctx.store);
    const spy = vi.spyOn(ctx.store, "transitionRedemption").mockImplementationOnce(async () => {
      throw new Error("update redemption: connection reset");
    });
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/couldn't save it/);
    spy.mockImplementation(real);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "placed" });
    // A check that hits a definite error still leaves it placed.
    fake.failNext(/^GET \/orders\//, 401);
    await expect(checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON)).rejects.toThrow(/didn't accept the API key/);
    expect(get(id).providerStatus).toBe("placed");
    await expect(ctx.store.recordProviderAttempt({ redemptionId: id, provider: "tremendous", status: "failed", providerRef: null, message: "x" })).rejects.toThrow(/already completed/);
    await expect(fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON)).rejects.toThrow(/can't be declined yet/);
    await checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON);
    expect(get(id).status).toBe("shipped");
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(fake.purchases).toBe(1);
  });

  it("with Tremendous turned off while an order waits, it can't be checked or bypassed from Kudos", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    const calls = fake.calls.length;
    await expect(checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, OFF)).rejects.toThrow(/Tremendous is turned off, so its order can't be checked/);
    await expect(fulfil(ctx.store, step(id, "ordered"), OFF)).rejects.toThrow(/still pending/);
    expect(fake.calls).toHaveLength(calls);
  });
});

describe("gift card catalog (admin)", () => {
  const productsOf = () => ctx.store.prizes.find((p) => p.id === coffee.id)!.denominations.filter((d) => d.isActive).map((d) => d.tremendousProductId);

  it("links a product picked from the catalog to every amount, or to one", async () => {
    useEnv(TREMENDOUS_ON);
    expect(await actions.setPrizeProductAction(null, form({ productId: "FAKEVISA001", prizeId: coffee.id, scope: "all" }))).toEqual({
      ok: true,
      message: "Every amount now uses Example Prepaid Card.",
    });
    expect(productsOf()).toEqual(["FAKEVISA001", "FAKEVISA001", "FAKEVISA001"]);
    const ten = coffee.denominations.find((d) => d.valueCents === 1000)!;
    expect(await actions.setPrizeProductAction(null, form({ productId: "FAKEBOOKS01", prizeId: coffee.id, scope: ten.id }))).toEqual({
      ok: true,
      message: "The $10 amount now uses Example Books Card.",
    });
    expect(productsOf()).toEqual(["FAKEBOOKS01", "FAKEVISA001", "FAKEVISA001"]);
    // One catalogue load for all of that (cached).
    expect(posts("GET", /^\/products/)).toBe(1);
  });

  it("refuses amounts the product doesn't sell, and products that aren't in the catalog", async () => {
    useEnv(TREMENDOUS_ON);
    fake.products[1]!.skus = [{ min: 20, max: 30, currency_code: "USD" }];
    expect(await actions.setPrizeProductAction(null, form({ productId: "FAKEBOOKS01", prizeId: coffee.id }))).toEqual({
      ok: false,
      message: "Example Books Card allows $20–$30; $10 and $50 aren't available. Change that amount, or link the others one at a time.",
    });
    expect(await actions.setPrizeProductAction(null, form({ productId: "NOSUCHPROD1", prizeId: coffee.id }))).toMatchObject({ ok: false, message: expect.stringMatching(/isn't in the Tremendous catalog/) });
    expect(await actions.setPrizeProductAction(null, form({ productId: "", prizeId: coffee.id }))).toMatchObject({ ok: false, message: expect.stringMatching(/Pick a gift card/) });
    expect(productsOf()).toEqual(["FAKECOFFEE1", "FAKECOFFEE1", "FAKECOFFEE1"]);
  });

  it("saving the prize form checks its amounts against the catalog too", async () => {
    useEnv(TREMENDOUS_ON);
    const fields = {
      id: coffee.id,
      type: "gift_card",
      name: coffee.name,
      brand: coffee.brand ?? "Example",
      description: "",
      sortOrder: "1",
      "denom.0.amount": "25",
      "denom.0.points": "250",
      "denom.1.amount": "500",
      "denom.1.points": "5000",
      catalogProduct: "FAKECOFFEE1",
    };
    expect(await actions.savePrizeAction(null, form(fields))).toEqual({ ok: false, message: "Example Coffee eGift allows $5–$100; $500 isn't available." });
    expect(await actions.savePrizeAction(null, form({ ...fields, "denom.1.amount": "50" }))).toMatchObject({ ok: true });
    expect(productsOf()).toEqual(["FAKECOFFEE1", "FAKECOFFEE1"]);
    expect(await actions.savePrizeAction(null, form({ ...fields, "denom.1.amount": "50", "denom.1.product": "NOSUCHPROD1" }))).toMatchObject({
      ok: false,
      message: "That gift card isn't in the list anymore. Choose another one.",
    });
  });

  it("Refresh catalog reloads it now", async () => {
    useEnv(TREMENDOUS_ON);
    expect(await actions.refreshTremendousCatalogAction(null, form({}))).toEqual({ ok: true, message: "Catalog refreshed: 3 gift cards." });
    expect(await actions.refreshTremendousCatalogAction(null, form({}))).toMatchObject({ ok: true });
    expect(posts("GET", /^\/products/)).toBe(2);
  });

  it("is admin-only", async () => {
    useEnv(TREMENDOUS_ON);
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
    await expect(actions.setPrizeProductAction(null, form({ productId: "FAKECOFFEE1", prizeId: coffee.id }))).rejects.toThrow();
    await expect(actions.refreshTremendousCatalogAction(null, form({}))).rejects.toThrow();
    await expect(actions.checkVendorOrderAction(null, form({ id: "x" }))).rejects.toThrow();
    expect(fake.calls).toHaveLength(0);
  });
});

describe("F3: no refund while a pending gift card may still go out", () => {
  /** A $25 request whose Tremendous order is waiting (PENDING APPROVAL): pending at the vendor. */
  async function pendingAtTremendous(): Promise<string> {
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    return id;
  }

  const check = (id: string, env: Record<string, string> = TREMENDOUS_ON) => checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, env);

  it.each([
    ["a refused API key (401)", 401],
    ["a forbidden answer (403)", 403],
    ["a rate limit (429)", 429],
    ["another client error (400)", 400],
    ["a network error", "network"],
    ["a timeout", "timeout"],
  ] as const)("%s while checking keeps it pending: no decline, no points back", async (_label, failure) => {
    const id = await pendingAtTremendous();
    fake.failNext(/^GET \/orders\//, failure);
    await expect(check(id)).rejects.toThrow(/^Not confirmed yet: .*Use “Check Tremendous”/);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    await expect(fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON)).rejects.toThrow(/can't be declined yet/);
    expect(entries(id)).toEqual(["hold"]);
    // Ordering again only checks (never a second purchase).
    fake.setStatus(fake.orders[0]!.id, "EXECUTED");
    await check(id);
    expect(get(id).status).toBe("shipped");
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(fake.purchases).toBe(1);
  });

  it("missing settings while checking keep it pending too", async () => {
    const id = await pendingAtTremendous();
    const calls = fake.calls.length;
    await expect(check(id, { KUDOS_TREMENDOUS_ENABLED: "1", KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: "BALANCE" })).rejects.toThrow(/^Not confirmed yet: Tremendous is turned on but not set up/);
    expect(fake.calls).toHaveLength(calls);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    await expect(fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON)).rejects.toThrow(/can't be declined yet/);
    expect(entries(id)).toEqual(["hold"]);
  });

  it("an order id Tremendous doesn't know (another account or base URL) keeps it pending", async () => {
    const id = await pendingAtTremendous();
    fake.failNext(/^GET \/orders\//, 404);
    await expect(check(id)).rejects.toThrow(/doesn't know order .* with this API key/);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    expect(entries(id)).toEqual(["hold"]);
  });

  it("a definite failure from a successful lookup marks it failed, and then the points can go back", async () => {
    const id = await pendingAtTremendous();
    fake.setStatus(fake.orders[0]!.id, "FAILED");
    await expect(check(id)).rejects.toThrow(/as failed, so no gift card was delivered/);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "failed" });
    await fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON);
    expect(entries(id).sort()).toEqual(["hold", "release"]);
  });

  it("placing a new order that Tremendous refuses outright (4xx) is still a definite failure", async () => {
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, 401);
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/didn't accept the API key/);
    expect(get(id)).toMatchObject({ providerStatus: "failed" });
    expect(fake.purchases).toBe(0);
  });
});

describe("F13: a request buys the gift card it was asked for", () => {
  it("re-mapping the amount after checkout still orders the product snapshotted at request time", async () => {
    const id = await approvedGiftCard();
    expect(get(id)).toMatchObject({ tremendousProductId: "FAKECOFFEE1", valueCents: 2500 });
    // The admin re-maps the $25 amount to another (fake) product and changes nothing else.
    const amount = coffee.denominations.find((d) => d.id === get(id).denominationId)!;
    const other = fake.products.find((p) => p.id !== "FAKECOFFEE1")!;
    amount.tremendousProductId = other.id;
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    const sent = JSON.parse(fake.orders[0]!.payload) as { reward: { products: string[]; value: { denomination: number } } };
    expect(sent.reward.products).toEqual(["FAKECOFFEE1"]);
    expect(sent.reward.value.denomination).toBe(25);
    // A new request (a minute later) takes the new mapping.
    ctx.store.now = () => new Date(Date.now() + 2 * 60_000);
    const next = await ctx.store.requestRedemption({ personId: requesterId, prizeId: coffee.id, denominationId: amount.id, variantId: null, shipping: null });
    expect(next.tremendousProductId).toBe(other.id);
  });
});

describe("F10: a vendor order stays with its vendor", () => {
  /** Bought at Tremendous, but saving "ordered" failed: approved with a placed order. */
  async function placedButApproved(): Promise<string> {
    const id = await approvedGiftCard();
    const real = ctx.store.transitionRedemption.bind(ctx.store);
    const spy = vi.spyOn(ctx.store, "transitionRedemption").mockImplementationOnce(async () => {
      throw new Error("update redemption: connection reset");
    });
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/couldn't save it/);
    spy.mockImplementation(real);
    expect(get(id)).toMatchObject({ status: "approved", provider: "tremendous", providerStatus: "placed" });
    return id;
  }

  it("with Tremendous turned off, it isn't handed to the manual path (no second purchase), and keeps its reference", async () => {
    const id = await placedButApproved();
    const ref = get(id).providerRef;
    expect(ref).toMatch(/^ORD/);
    await expect(fulfil(ctx.store, step(id, "ordered", { providerRef: "BY-HAND-1" }), OFF)).rejects.toThrow(
      `This request already has a Tremendous order (${ref}). Turn Tremendous back on and use “Check Tremendous” to settle it, instead of buying it again by hand`,
    );
    expect(get(id)).toMatchObject({ status: "approved", providerRef: ref });
    expect(entries(id)).toEqual(["hold"]);
    // Settled where it was bought: one spend, the same order, no second purchase.
    await checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON);
    expect(get(id)).toMatchObject({ status: "shipped", providerRef: ref });
    expect(entries(id)).toEqual(["hold", "spend"]);
    expect(fake.purchases).toBe(1);
  });

  it("the queue says to settle it in Tremendous instead of offering Mark ordered", async () => {
    const { primaryAction, needsAttention } = await import("@/lib/redemptions/queue");
    const id = await placedButApproved();
    const ctxOff = { vendor: null, prize: coffee, denominationId: get(id).denominationId };
    expect(primaryAction(get(id), ctxOff)).toBeNull();
    expect(needsAttention(get(id), ctxOff)).toBe("Has a Tremendous order: turn Tremendous back on and check it (don't buy it by hand)");
    expect(primaryAction(get(id), { ...ctxOff, vendor: "Tremendous" })).toEqual({ kind: "check-vendor", label: "Check Tremendous" });
  });

  it("a dead vendor order bought again by hand keeps the vendor's reference; the hand one goes in the note", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    const ref = fake.orders[0]!.id;
    fake.setStatus(ref, "CANCELED");
    await expect(checkVendorOrder(ctx.store, { redemptionId: id, actor: ADMIN_EMAIL }, TREMENDOUS_ON)).rejects.toThrow(/canceled/);
    await fulfil(ctx.store, step(id, "ordered", { providerRef: "RECEIPT-99" }), OFF);
    expect(get(id)).toMatchObject({ status: "ordered", providerRef: ref, adminNote: expect.stringContaining("Bought by hand: RECEIPT-99") });
  });

  it("the store refuses to replace a vendor's reference (mirrors the database guard)", async () => {
    const id = await placedButApproved();
    await expect(ctx.store.transitionRedemption({ redemptionId: id, to: "ordered", actor: ADMIN_EMAIL, providerRef: "OTHER-REF" })).rejects.toThrow(/its reference can't be replaced/);
  });
});

describe("F19: two Mark ordered clicks at once", () => {
  it("only one reaches Tremendous; the other is told it's already in progress", async () => {
    const id = await approvedGiftCard();
    const results = await Promise.allSettled([fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON), fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)]);
    expect(posts("POST", /^\/orders$/)).toBe(1);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const loser = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(String(loser.reason.message)).toBe("This request is already being ordered from Tremendous. Refresh in a moment to see where it stands");
    expect(get(id).status).toBe("shipped");
    expect(entries(id)).toEqual(["hold", "spend"]);
  });

  it("a retry after a definite failure claims it from 'failed'", async () => {
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, 402);
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow();
    expect(get(id).providerStatus).toBe("failed");
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    expect(get(id).status).toBe("shipped");
  });
});

describe("review round 1: the queue and detail page follow the snapshot and held orders", () => {
  it("an amount un-mapped after checkout still offers Order with Tremendous (the snapshot is used)", async () => {
    const { primaryAction } = await import("@/lib/redemptions/queue");
    const id = await approvedGiftCard();
    coffee.denominations.find((d) => d.id === get(id).denominationId)!.tremendousProductId = null;
    expect(primaryAction(get(id), { vendor: "Tremendous", prize: coffee, denominationId: get(id).denominationId })).toEqual({
      kind: "transition",
      to: "ordered",
      label: "Order with Tremendous",
    });
  });

  it("with Tremendous off and its order completed, the detail page offers no hand steps", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { RedemptionActions } = await import("@/components/admin/RedemptionActions");
    const id = await approvedGiftCard();
    await ctx.store.recordProviderAttempt({ redemptionId: id, provider: "tremendous", status: "placed", providerRef: "ORD000123", message: null });
    const html = renderToStaticMarkup(createElement(RedemptionActions, { r: get(id), prize: coffee, vendor: null, linkBlocker: null }));
    expect(html).toContain("This request has a Tremendous order, but Tremendous is turned off.");
    expect(html).not.toMatch(/Mark ordered|Decline \(return points\)/);
  });
});

describe("F3 (review round 2): sending a pending order again never buys twice", () => {
  it("if Tremendous does have it, 'send again' only finds and settles it (no second POST)", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    const id = await approvedGiftCard();
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    fake.setStatus(fake.orders[0]!.id, "EXECUTED");
    await fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON);
    expect(posts("POST", /^\/orders$/)).toBe(1);
    expect(get(id).status).toBe("shipped");
  });

  it("right after sending (still in flight), 'send again' waits instead of re-sending", async () => {
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, "network");
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/Couldn't reach Tremendous/);
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/doesn't show this order yet/);
    expect(posts("POST", /^\/orders$/)).toBe(1);
  });
});

describe("F3 (review round 3): a refused resend never unlocks a refund", () => {
  it("the first send may have bought it: a 401 on the resend keeps it pending", async () => {
    const id = await approvedGiftCard();
    fake.failNext(/^POST \/orders$/, "timeout");
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow();
    get(id).providerUpdatedAt = new Date(Date.now() - 3 * 60_000);
    fake.failNext(/^POST \/orders$/, 401);
    await expect(fulfil(ctx.store, step(id, "ordered"), TREMENDOUS_ON)).rejects.toThrow(/^Not confirmed yet/);
    expect(get(id)).toMatchObject({ status: "approved", providerStatus: "pending" });
    await expect(fulfil(ctx.store, step(id, "declined"), TREMENDOUS_ON)).rejects.toThrow(/can't be declined yet/);
    expect(entries(id)).toEqual(["hold"]);
  });
});
