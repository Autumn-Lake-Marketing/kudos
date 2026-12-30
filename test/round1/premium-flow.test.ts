import { delivery, deliveryForm, reviewedForm } from "../delivery";
import { renderHtml } from "../render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { storePageHtml } from "../store-pages";

// Round 1 step 5: the member's premium gift checkout (address, sale price on the server), the Gift
// shelf (buying details, points, sale, price checks, reviews, markup) and the Order queue (order
// number, what we paid, tracking, the shipped DM), on MemoryStore with the fake Slack client.

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  deferred: [] as (() => Promise<void>)[],
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  cancelOwnRedemption: async (id: string, personId: string) => ctx.store.cancelRedemptionFor({ redemptionId: id, personId }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { requestRedemptionAction, reviewDeliveryAction } = await import("@/app/prizes/actions");
const { default: PrizesPage } = await import("@/app/prizes/page");
const { default: PrizePage } = await import("@/app/rewards/[id]/page");
const { default: CheckoutPage } = await import("@/app/prizes/[id]/checkout/page");
const { default: GiftShelfPage } = await import("@/app/admin/rewards/gift-shelf/page");
const { default: GiftPage } = await import("@/app/admin/rewards/gift-shelf/[id]/page");
const { default: OrderQueuePage } = await import("@/app/admin/rewards/orders/page");
const actions = await import("@/app/admin/rewards/actions");
const { transitionRedemptionAction } = await import("@/app/admin/points-actions");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const HEAD: SessionUser = { id: "u-head", email: "daniel.levi@example.com", emailVerified: true };
const MAYA: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
const NOW = new Date();
const html = async (page: Promise<React.ReactNode>) => await renderHtml(page);
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const ADDRESS = { name: "Maya Cohen", line1: "1 Example Street" };
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const gift = (key: string) => ctx.store.prizes.find((p) => p.id === `premium-${key}`)!;

/** Places Maya's request for a gift through the real checkout action. */
async function checkout(prize: Prize, given?: Record<string, string>) {
  ctx.user = MAYA;
  const fields = given ?? (await reviewedForm(reviewDeliveryAction, ADDRESS));
  try {
    return await requestRedemptionAction({ ok: false, message: "" }, form({ prizeId: prize.id, requestKey: crypto.randomUUID(), ...fields }));
  } catch (error) {
    const m = /^REDIRECT:\/redemptions\/([^?]+)/.exec((error as Error).message);
    if (m) return { ok: true, id: m[1]! };
    throw error;
  }
}

/** The signed-in admin claims a request in the Order queue. */
const claim = async (id: string) => expect(await actions.claimOrderAction(null, form({ id }))).toMatchObject({ ok: true });

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
  const shelf = premiumShelfRows({ now: NOW, published: ["jbl-charge-6", "yeti-rambler-20-oz-tumbler"] });
  ctx.store.prizes.push(...shelf.prizes);
  for (const s of shelf.sourcing) ctx.store.sourcing.set(s.prizeId, s);
  ctx.store.priceChecks.push(...shelf.checks);
  // The seeded sale ends 2026-12-01; keep it running for these tests whatever today is.
  gift("jbl-charge-6").saleEndsAt = new Date(NOW.getTime() + 86_400_000);
  ctx.store.ledger.push({ id: "top-up", kind: "adjust", personId: person(MAYA.email!).id, amount: 5000, giverId: null, kudosId: null, redemptionId: null, reason: "Test", createdBy: "t", createdAt: NOW });
  ctx.store.giving.set(person(HEAD.email!).id, { personId: person(HEAD.email!).id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
  person(MAYA.email!).slackUserId = "U0MAYA";
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = MAYA;
});

describe("the member's shop: premium gifts", () => {
  it("shows the sale badge with the regular points struck through, and no buying details", async () => {
    // The store home's rows and the Premium gifts page (the shop's grid) alike.
    const home = await html(PrizesPage({ searchParams: Promise.resolve({}) }));
    expect(home).toContain("JBL Charge 6");
    expect(home).toContain('class="prize-tag sale"');
    const page = await storePageHtml({ category: "premium_gifts" });
    expect(page).toContain("JBL Charge 6");
    expect(page).toContain('class="prize-tag sale"');
    expect(page).toMatch(/<s[^>]*>1,695<\/s>\s*<strong>1,500<\/strong>/);
    // Drafts aren't there.
    expect(page).not.toContain("Ninja Air Fryer");
    for (const secret of ["amazon.com", "Amazon", "regular_cost", "18,000", "B0", "Retailer"]) expect(page, secret).not.toContain(secret);
    const detail = await html(PrizePage({ params: Promise.resolve({ id: gift("jbl-charge-6").id }), searchParams: Promise.resolve({}) }));
    expect(detail).toContain("Sale");
    expect(detail).not.toContain("amazon.com");
  });

  it("a stock-hidden gift is out of the shop and refused at checkout", async () => {
    await ctx.store.recordPriceCheck({ prizeId: gift("jbl-charge-6").id, observedCents: null, regularCents: null, stockStatus: "out_of_stock", onSale: false, source: null, checkedBy: "admin", actor: "x", note: null });
    for (const page of [await html(PrizesPage({ searchParams: Promise.resolve({}) })), await storePageHtml({ category: "premium_gifts" }), await storePageHtml()]) {
      expect(page).not.toContain("JBL Charge 6");
    }
    const result = await checkout(gift("jbl-charge-6"));
    expect(result).toMatchObject({ ok: false, message: "That gift is out of stock right now." });
  });

  it("checkout needs an address, is priced by the server at the sale, and prefills the saved address next time", async () => {
    const noAddress = await checkout(gift("jbl-charge-6"), {});
    expect(noAddress).toMatchObject({ ok: false });
    expect((noAddress as { message: string }).message).toMatch(/^Full name: Enter a full name/);
    // A whole address that skipped the review step is refused too, and nothing is held.
    const held = ctx.store.ledger.length;
    expect(await checkout(gift("jbl-charge-6"), deliveryForm(ADDRESS))).toMatchObject({ ok: false, reviewAgain: true });
    expect(ctx.store.ledger).toHaveLength(held);
    // A forged cost in the form is ignored (the server prices it).
    const placed = (await checkout(gift("jbl-charge-6"), { ...(await reviewedForm(reviewDeliveryAction, ADDRESS)), cost: "1", points: "1" })) as { ok: true; id: string };
    expect(placed.ok).toBe(true);
    const r = ctx.store.redemptions.find((x) => x.id === placed.id)!;
    expect(r.points).toBe(1500);
    expect(r.shipping?.line1).toBe("1 Example Street");
    const page = await html(CheckoutPage({ params: Promise.resolve({ id: gift("yeti-rambler-20-oz-tumbler").id }), searchParams: Promise.resolve({}) }));
    expect(page).toContain('value="1 Example Street"');
    expect(page).toContain("Filled in from your saved address");
  });
});

describe("a gift that comes in sizes", () => {
  it("asks for one at checkout, and whoever buys it sees the size in the Order queue", async () => {
    const hoodie = gift("nike-sportswear-club-fleece-pullover-hoodie");
    hoodie.isPublished = true;
    const page = await html(CheckoutPage({ params: Promise.resolve({ id: hoodie.id }), searchParams: Promise.resolve({}) }));
    expect(page).toMatch(/<span>Size<\/span><select name="answer.0" required="">/);
    for (const size of ["XS", "M", "4XL"]) expect(page).toContain(`<option value="${size}">${size}</option>`);
    const held = ctx.store.ledger.length;
    for (const size of [{}, { "answer.0": "Huge" }] as Record<string, string>[]) {
      expect(await checkout(hoodie, { ...(await reviewedForm(reviewDeliveryAction, ADDRESS)), ...size })).toMatchObject({ ok: false, message: expect.stringContaining("“Size”") });
    }
    expect(ctx.store.ledger).toHaveLength(held);
    const placed = (await checkout(hoodie, { ...(await reviewedForm(reviewDeliveryAction, ADDRESS)), "answer.0": "L" })) as { ok: true; id: string };
    expect(placed.ok).toBe(true);
    await ctx.store.actOnRedemption({ redemptionId: placed.id, action: "approve", actor: "x@example.com" });
    ctx.user = HEAD;
    expect(await html(OrderQueuePage({ searchParams: Promise.resolve({ request: placed.id }) }))).toContain('Nike Sportswear Club Fleece Pullover Hoodie<span class="muted"> · Size: L</span>');
  });

  it("can't be a direct gift, which never asks for a size: not offered, and refused if sent anyway", async () => {
    ctx.user = HEAD;
    const { default: DirectGiftsPage } = await import("@/app/admin/rewards/direct-gifts/page");
    const page = await html(DirectGiftsPage());
    expect(page).toContain(`<option value="${gift("cotopaxi-teca-fleece-beanie").id}">`);
    for (const key of ["nike-sportswear-club-fleece-pullover-hoodie", "darn-tough-men-s-hiker-micro-crew-socks", "cotopaxi-fuego-down-hooded-jacket-men-s", "faherty-jackson-crew-sweater", "brooklinen-dreamweave-waffle-robe"]) {
      expect(page, key).not.toContain(`value="${gift(key).id}"`);
      const sent = await actions.sendDirectGiftAction({ ok: false, message: "" }, form({ requestKey: crypto.randomUUID(), personId: person(MAYA.email!).id, prizeId: gift(key).id, addressMode: "slack" }));
      expect(sent, key).toMatchObject({ ok: false, message: "This gift comes in sizes, and a direct gift can't ask for one. Pick another gift." });
    }
    expect(ctx.store.directGifts).toHaveLength(0);
  });
});

describe("Admin > Rewards > Gift shelf", () => {
  it("lists the drafts with their buying details; a member can't open it", async () => {
    ctx.user = HEAD;
    const page = await html(GiftShelfPage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("Gift shelf");
    expect(page).toContain("Ninja Air Fryer 4 Qt");
    expect(page).toContain("https://www.amazon.com/dp/");
    expect(page).toContain("Draft");
    // Regular admins don't get the markup form.
    expect(page).not.toContain("Save markup");
    ctx.user = OWNER;
    expect(await html(GiftShelfPage({ searchParams: Promise.resolve({}) }))).toContain("Save markup");
    ctx.user = MAYA;
    await expect(GiftShelfPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(/REDIRECT:\/not-allowed/);
  });

  it("only super admins and owners change the markup (server-checked)", async () => {
    ctx.user = HEAD;
    await expect(actions.saveMarkupAction({ ok: false, message: "" }, form({ markup: "1.2", threshold: "10" }))).rejects.toThrow(/not_super_admin/);
    expect(ctx.store.settings.premiumMarkup).toBe(1.07);
    ctx.user = OWNER;
    expect(await actions.saveMarkupAction({ ok: false, message: "" }, form({ markup: "1.1", threshold: "15" }))).toMatchObject({ ok: true });
    expect(ctx.store.settings).toMatchObject({ premiumMarkup: 1.1, priceReviewThresholdPct: 15 });
    expect(await actions.saveMarkupAction({ ok: false, message: "" }, form({ markup: "0.5", threshold: "15" }))).toMatchObject({ ok: false });
    // No gift's points changed.
    expect(gift("jbl-charge-6").pointCost).toBe(1695);
  });

  it("points: the suggestion saves without a reason; anything else needs one", async () => {
    ctx.user = HEAD;
    const id = gift("yeti-rambler-20-oz-tumbler").id;
    expect(await actions.saveGiftPointsAction({ ok: false, message: "" }, form({ prizeId: id, points: "400" }))).toMatchObject({ ok: false });
    expect(await actions.saveGiftPointsAction({ ok: false, message: "" }, form({ prizeId: id, points: "400", reason: "Round number" }))).toMatchObject({ ok: true });
    expect(gift("yeti-rambler-20-oz-tumbler").pointCost).toBe(400);
    expect(ctx.store.sourcing.get(id)!.pointsOverrideReason).toBe("Round number");
    expect(await actions.saveGiftPointsAction({ ok: false, message: "" }, form({ prizeId: id, points: "375" }))).toMatchObject({ ok: true });
    expect(ctx.store.sourcing.get(id)!.pointsOverrideReason).toBeNull();
  });

  it("sales: set below the regular points, with an end; end it", async () => {
    ctx.user = HEAD;
    const id = gift("yeti-rambler-20-oz-tumbler").id;
    expect(await actions.saveSaleAction({ ok: false, message: "" }, form({ prizeId: id, salePoints: "400" }))).toMatchObject({ ok: false });
    expect(await actions.saveSaleAction({ ok: false, message: "" }, form({ prizeId: id, salePoints: "300", saleEndsAt: "2099-12-01T23:59" }))).toMatchObject({ ok: true });
    expect(gift("yeti-rambler-20-oz-tumbler")).toMatchObject({ salePointCost: 300 });
    expect(gift("yeti-rambler-20-oz-tumbler").saleEndsAt!.toISOString()).toBe("2099-12-01T21:59:00.000Z");
    expect(await actions.saveSaleAction({ ok: false, message: "" }, form({ prizeId: id, salePoints: "" }))).toMatchObject({ ok: true, message: "Sale ended." });
    expect(gift("yeti-rambler-20-oz-tumbler").salePointCost).toBeNull();
  });

  it("a price check records history, a jump waits for review (points unchanged) and accept/dismiss decide it", async () => {
    ctx.user = HEAD;
    const id = gift("yeti-rambler-20-oz-tumbler").id;
    const result = await actions.recordPriceCheckAction({ ok: false, message: "" }, form({ prizeId: id, observed: "40", stockStatus: "in_stock", source: "store page" }));
    expect(result!.ok).toBe(true);
    expect(result!.message).toMatch(/review is waiting: 375 → 430 points/);
    expect(gift("yeti-rambler-20-oz-tumbler").pointCost).toBe(375);
    const review = ctx.store.priceReviews.find((r) => r.prizeId === id && r.status === "pending")!;
    expect(await html(GiftShelfPage({ searchParams: Promise.resolve({}) }))).toContain("Price reviews waiting (1)");
    expect(await html(GiftPage({ params: Promise.resolve({ id }) }))).toContain("Price review waiting");
    expect(await actions.decidePriceReviewAction({ ok: false, message: "" }, form({ reviewId: review.id, decision: "accept" }))).toMatchObject({ ok: true });
    expect(gift("yeti-rambler-20-oz-tumbler").pointCost).toBe(430);
    expect((await actions.decidePriceReviewAction({ ok: false, message: "" }, form({ reviewId: review.id, decision: "dismiss" })))!.message).toMatch(/Already accepted/);

    const hide = await actions.recordPriceCheckAction({ ok: false, message: "" }, form({ prizeId: id, stockStatus: "discontinued" }));
    expect(hide!.message).toMatch(/hidden from the shop/);
    expect(gift("yeti-rambler-20-oz-tumbler").stockHidden).toBe(true);
    expect(ctx.store.priceChecks.filter((c) => c.prizeId === id)).toHaveLength(3);
  });

  it("buying details save through the admin's store and reject a non-https link", async () => {
    ctx.user = HEAD;
    const id = gift("yeti-rambler-20-oz-tumbler").id;
    expect(await actions.saveSourcingAction({ ok: false, message: "" }, form({ prizeId: id, buyUrl: "http://shop.example.com" }))).toMatchObject({ ok: false });
    expect(await actions.saveSourcingAction({ ok: false, message: "" }, form({ prizeId: id, buyUrl: "https://shop.example.com/t", supplier: "Example Shop", regularCost: "36.00", compareCoins: "450" }))).toMatchObject({ ok: true });
    expect(ctx.store.sourcing.get(id)).toMatchObject({ buyUrl: "https://shop.example.com/t", supplier: "Example Shop", regularCostCents: 3600, compareCoins: 450, updatedBy: HEAD.email });
    ctx.user = MAYA;
    await expect(actions.saveSourcingAction({ ok: false, message: "" }, form({ prizeId: id, supplier: "Sneaky" }))).rejects.toThrow(/Admin access required/);
  });
});

describe("Admin > Rewards > Order queue", () => {
  it("approved → ordered (order number, actual paid) → shipped (DM with tracking) → delivered", async () => {
    const placed = (await checkout(gift("jbl-charge-6"))) as { ok: true; id: string };
    ctx.user = HEAD;
    await ctx.store.actOnRedemption({ redemptionId: placed.id, action: "approve", actor: HEAD.email! });
    let page = await html(OrderQueuePage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("JBL Charge 6");
    expect(page).toContain("1 Example Street");
    expect(page).toContain("https://www.amazon.com/dp/");
    expect(page).toContain("$139.95");

    // The general transition can't skip the queue.
    expect((await transitionRedemptionAction({ ok: false, message: "" }, form({ id: placed.id, to: "ordered" })))!.message).toMatch(/Order queue/);

    expect(await actions.recordOrderAction({ ok: false, message: "" }, form({ id: placed.id, retailer: "Amazon", orderNumber: "A-1", actualPaid: "140" }))).toMatchObject({ ok: false, message: "Claim it first, so nobody else buys it too." });
    await claim(placed.id);
    expect(await actions.recordOrderAction({ ok: false, message: "" }, form({ id: placed.id, retailer: "Amazon", orderNumber: "", actualPaid: "140" }))).toMatchObject({ ok: false });
    expect(await actions.recordOrderAction({ ok: false, message: "" }, form({ id: placed.id, orderNumber: "A-1", actualPaid: "140" }))).toMatchObject({ ok: false });
    const ordered = await actions.recordOrderAction({ ok: false, message: "" }, form({ id: placed.id, retailer: "Amazon", orderNumber: "112-0000000-0000001", actualPaid: "139.95" }));
    expect(ordered).toMatchObject({ ok: true });
    expect(ctx.store.giftOrders[0]).toMatchObject({ orderNumber: "112-0000000-0000001", actualPaidCents: 13_995, orderedBy: HEAD.email });
    expect(ctx.store.redemptions.find((r) => r.id === placed.id)!.status).toBe("ordered");
    ctx.slack.posted.length = 0;

    expect(await actions.shipOrderAction({ ok: false, message: "" }, form({ id: placed.id }))).toMatchObject({ ok: false });
    expect(await actions.shipOrderAction({ ok: false, message: "" }, form({ id: placed.id, trackingNumber: "1Z999AA10123456784", trackingCarrier: "UPS", trackingUrl: "https://track.example.com/1Z999", shareable: "on" }))).toMatchObject({ ok: true });
    const maya = person(MAYA.email!);
    const dm = ctx.slack.posted.find((m) => m.channel === maya.slackUserId)!;
    expect(dm.text).toContain("*JBL Charge 6* is on its way");
    expect(JSON.stringify(dm.blocks)).toContain("UPS 1Z999AA10123456784");
    expect(JSON.stringify(dm.blocks)).toContain("https://track.example.com/1Z999");
    // The member's DM never carries what we paid or the order number.
    expect(JSON.stringify(dm)).not.toContain("139.95");
    expect(JSON.stringify(dm)).not.toContain("112-0000000");

    page = await html(OrderQueuePage({ searchParams: Promise.resolve({ stage: "shipped" }) }));
    expect(page).toContain("Mark delivered");
    expect(await actions.deliveredOrderAction({ ok: false, message: "" }, form({ id: placed.id }))).toMatchObject({ ok: true });
    expect(ctx.store.redemptions.find((r) => r.id === placed.id)!.status).toBe("delivered");
    expect(ctx.store.ledger.filter((e) => e.redemptionId === placed.id && e.kind === "spend")).toHaveLength(1);
  });

  it("decline still refunds a premium gift", async () => {
    const placed = (await checkout(gift("jbl-charge-6"))) as { ok: true; id: string };
    const maya = person(MAYA.email!).id;
    const held = ctx.store.ledger.filter((e) => e.personId === maya).reduce((n, e) => n + (e.kind === "hold" ? -e.amount : e.kind === "release" ? e.amount : e.kind === "spend" ? 0 : e.amount), 0);
    ctx.user = HEAD;
    expect(await transitionRedemptionAction({ ok: false, message: "" }, form({ id: placed.id, to: "declined" }))).toMatchObject({ ok: true });
    const after = ctx.store.ledger.filter((e) => e.personId === maya).reduce((n, e) => n + (e.kind === "hold" ? -e.amount : e.kind === "release" ? e.amount : e.kind === "spend" ? 0 : e.amount), 0);
    expect(after - held).toBe(1500);
  });

  it("members can't use the order actions", async () => {
    ctx.user = MAYA;
    await expect(actions.recordOrderAction({ ok: false, message: "" }, form({ id: "x", orderNumber: "1", actualPaid: "1" }))).rejects.toThrow(/Admin access required/);
    await expect(OrderQueuePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(/REDIRECT:\/not-allowed/);
  });
});

describe("the prize editor for a premium gift", () => {
  it("shows its category and brand, and links to the Gift shelf", async () => {
    const { default: EditPrizePage } = await import("@/app/admin/prizes/[id]/page");
    ctx.user = OWNER;
    const page = await renderHtml(EditPrizePage({ params: Promise.resolve({ id: gift("jbl-charge-6").id }), searchParams: Promise.resolve({}) } as never));
    expect(page).toContain("Shop category: <strong>Premium gifts</strong>");
    expect(page).toContain('name="brand"');
    expect(page).toContain('value="JBL"');
    expect(page).toContain("/admin/rewards/gift-shelf");
  });
});

describe("review round 1 fixes", () => {
  async function approvedJbl() {
    const placed = (await checkout(gift("jbl-charge-6"))) as { ok: true; id: string };
    await ctx.store.actOnRedemption({ redemptionId: placed.id, action: "approve", actor: HEAD.email! });
    ctx.user = HEAD;
    return placed.id;
  }

  it("the prize editor keeps a premium gift's points (they change only on the Gift shelf)", async () => {
    const { savePrizeAction } = await import("@/app/admin/points-actions");
    ctx.user = OWNER;
    const g = gift("yeti-rambler-20-oz-tumbler");
    const f = new FormData();
    for (const [k, v] of Object.entries({ id: g.id, type: "premium_gift", name: "YETI Rambler", description: "Hot or cold.", brand: "YETI", pointCost: "1", isPublished: "on" })) f.set(k, v);
    expect(await savePrizeAction({ ok: false, message: "" }, f)).toMatchObject({ ok: true });
    expect(gift("yeti-rambler-20-oz-tumbler")).toMatchObject({ name: "YETI Rambler", pointCost: 375, brand: "YETI" });
  });

  it("a second Mark ordered keeps the first order and says who placed it", async () => {
    const id = await approvedJbl();
    await claim(id);
    await actions.recordOrderAction({ ok: false, message: "" }, form({ id, retailer: "Example Shop", orderNumber: "FIRST-1", actualPaid: "139.95" }));
    const second = await actions.recordOrderAction({ ok: false, message: "" }, form({ id, retailer: "Example Shop", orderNumber: "SECOND-2", actualPaid: "140" }));
    expect(second!.message).toBe(`Already ordered by ${HEAD.email} (order FIRST-1, paid $139.95). Nothing changed.`);
    expect(ctx.store.giftOrders).toHaveLength(1);
  });

  it("a premium gift can't be marked delivered before it's shipped from the queue", async () => {
    const { transitionRedemptionAction } = await import("@/app/admin/points-actions");
    const id = await approvedJbl();
    await claim(id);
    await actions.recordOrderAction({ ok: false, message: "" }, form({ id, retailer: "Example Shop", orderNumber: "A-1", actualPaid: "139.95" }));
    expect((await transitionRedemptionAction({ ok: false, message: "" }, form({ id, to: "delivered" })))!.message).toMatch(/Order queue/);
    expect(ctx.store.redemptions.find((r) => r.id === id)!.status).toBe("ordered");
  });

  it("a shirt marked ordered before claims existed is claimed and recorded in the queue", async () => {
    const tee = ctx.store.prizes.find((p) => p.type === "apparel" && p.isPublished)!;
    const variant = tee.variants.find((v) => v.isActive && v.stock > 0)!;
    ctx.user = MAYA;
    const r = await ctx.store.requestRedemption({ personId: person(MAYA.email!).id, prizeId: tee.id, denominationId: null, variantId: variant.id, shipping: delivery(ADDRESS) });
    await ctx.store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "x@example.com" });
    // As it was left by the older page: ordered, its points spent, nothing recorded.
    Object.assign(ctx.store.redemptions.find((x) => x.id === r.id)!, { status: "ordered", orderedAt: NOW });
    ctx.user = HEAD;
    expect(await html(OrderQueuePage({ searchParams: Promise.resolve({ stage: "ordered" }) }))).toContain("Claim it to buy it");
    await claim(r.id);
    const page = await html(OrderQueuePage({ searchParams: Promise.resolve({ stage: "ordered" }) }));
    const card = page.slice(page.indexOf(tee.name));
    expect(card.slice(0, card.indexOf("</li>"))).toContain('name="orderNumber"');
    expect(await actions.recordOrderAction({ ok: false, message: "" }, form({ id: r.id, retailer: "Shirt Shop", orderNumber: "TEE-9", actualPaid: "15" }))).toMatchObject({ ok: true, message: "Order details saved." });
    expect(await actions.shipOrderAction({ ok: false, message: "" }, form({ id: r.id, trackingNumber: "T999", trackingCarrier: "USPS" }))).toMatchObject({ ok: true });
  });

  it("the member's request page and the admin's show a tracking number without a link", async () => {
    const { default: RedemptionPage } = await import("@/app/redemptions/[id]/page");
    const id = await approvedJbl();
    await claim(id);
    await actions.recordOrderAction({ ok: false, message: "" }, form({ id, retailer: "Example Shop", orderNumber: "A-1", actualPaid: "139.95" }));
    await actions.shipOrderAction({ ok: false, message: "" }, form({ id, trackingNumber: "1Z999", trackingCarrier: "UPS" }));
    ctx.user = MAYA;
    expect(await html(RedemptionPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) } as never))).toContain("UPS 1Z999");
  });

  it("a repeat Mark ordered with the same number but another amount says nothing changed; Mark delivered from the queue needs shipped", async () => {
    const id = await approvedJbl();
    await claim(id);
    await actions.recordOrderAction({ ok: false, message: "" }, form({ id, retailer: "Example Shop", orderNumber: "SAME-1", actualPaid: "139.95" }));
    expect((await actions.recordOrderAction({ ok: false, message: "" }, form({ id, retailer: "Example Shop", orderNumber: "SAME-1", actualPaid: "100" })))!.message).toMatch(/Already ordered.*Nothing changed/);
    expect(ctx.store.giftOrders[0]!.actualPaidCents).toBe(13_995);
    expect(await actions.deliveredOrderAction({ ok: false, message: "" }, form({ id }))).toMatchObject({ ok: false, message: "Mark it shipped (with the tracking) first." });
    expect(ctx.store.redemptions.find((r) => r.id === id)!.status).toBe("ordered");
  });

  it("hand edits to the regular cost or the points make a waiting price review out of date", async () => {
    ctx.user = HEAD;
    const id = gift("yeti-rambler-20-oz-tumbler").id;
    await actions.recordPriceCheckAction({ ok: false, message: "" }, form({ prizeId: id, observed: "40", stockStatus: "in_stock" }));
    expect(ctx.store.priceReviews.filter((r) => r.prizeId === id && r.status === "pending")).toHaveLength(1);
    await actions.saveGiftPointsAction({ ok: false, message: "" }, form({ prizeId: id, points: "380", reason: "Rounded" }));
    expect(ctx.store.priceReviews.filter((r) => r.prizeId === id && r.status === "pending")).toHaveLength(0);
  });

  it("points on a gift with no buying details keep their reason; an untouched cost box writes nothing", async () => {
    ctx.user = HEAD;
    const id = gift("yeti-rambler-20-oz-tumbler").id;
    ctx.store.sourcing.delete(id);
    expect(await actions.saveGiftPointsAction({ ok: false, message: "" }, form({ prizeId: id, points: "400", reason: "No price yet" }))).toMatchObject({ ok: true });
    expect(ctx.store.sourcing.get(id)).toMatchObject({ pointsOverrideReason: "No price yet" });
    await actions.recordPriceCheckAction({ ok: false, message: "" }, form({ prizeId: id, observed: "40", stockStatus: "in_stock" }));
    expect(ctx.store.priceReviews.filter((r) => r.prizeId === id && r.status === "pending")).toHaveLength(1);
    // The buying details form re-sent with its cost box as it was opened: the waiting review stays.
    expect(await actions.saveSourcingAction({ ok: false, message: "" }, form({ prizeId: id, supplier: "Example Shop", regularCost: "", regularCostWas: "" }))).toMatchObject({ ok: true });
    expect(ctx.store.priceReviews.filter((r) => r.prizeId === id && r.status === "pending")).toHaveLength(1);
  });

  it("a second Mark delivered on the request page says it's already delivered", async () => {
    const { transitionRedemptionAction } = await import("@/app/admin/points-actions");
    const id = await approvedJbl();
    await claim(id);
    await actions.recordOrderAction({ ok: false, message: "" }, form({ id, retailer: "Example Shop", orderNumber: "A-1", actualPaid: "139.95" }));
    await actions.shipOrderAction({ ok: false, message: "" }, form({ id, trackingNumber: "1Z999", trackingCarrier: "UPS" }));
    expect(await transitionRedemptionAction({ ok: false, message: "" }, form({ id, to: "delivered" }))).toMatchObject({ ok: true });
    expect(await transitionRedemptionAction({ ok: false, message: "" }, form({ id, to: "delivered" }))).toMatchObject({ ok: true, message: "Already delivered. Nothing changed." });
  });

  it("tracking links can't break Slack's link format", async () => {
    const { parseTrackingUrl } = await import("@/lib/premium/tracking");
    expect(parseTrackingUrl("https://track.example.com/a|b")).toEqual({ ok: true, url: "https://track.example.com/a%7Cb" });
  });

  it("an ended sale doesn't hold the points up", async () => {
    ctx.user = HEAD;
    const g = gift("jbl-charge-6");
    g.saleEndsAt = new Date(Date.now() - 60_000);
    expect(await actions.saveGiftPointsAction({ ok: false, message: "" }, form({ prizeId: g.id, points: "1400", reason: "Clearance" }))).toMatchObject({ ok: true });
    expect(gift("jbl-charge-6")).toMatchObject({ pointCost: 1400, salePointCost: null });
  });
});

describe("review round 5 fixes", () => {
  it("the cost box and the value it was opened with change together when the saved cost changes", async () => {
    ctx.user = HEAD;
    const id = gift("yeti-rambler-20-oz-tumbler").id;
    const keys = (page: string) => [...page.matchAll(/<input[^>]*name="regularCost(?:Was)?"[^>]*>/g)].map((m) => m[0]);
    const before = keys(await html(GiftPage({ params: Promise.resolve({ id }) })));
    expect(before.join(" ")).toContain('value="35.00"');
    expect(before.join(" ")).toContain('value="3500"');
    await ctx.store.setRegularCost({ prizeId: id, cents: 4500, actor: "x@example.com" });
    const after = keys(await html(GiftPage({ params: Promise.resolve({ id }) })));
    expect(after.join(" ")).toContain('value="45.00"');
    expect(after.join(" ")).toContain('value="4500"');
  });
});

describe("ordering a single premium gift from Requests", () => {
  it("opens only that order and keeps it selected for tracking", async () => {
    const { default: List } = await import("@/app/admin/redemptions/page");
    const { default: Detail } = await import("@/app/admin/redemptions/[id]/page");
    const first = await checkout(gift("jbl-charge-6")) as { id: string };
    const other = await checkout(gift("yeti-rambler-20-oz-tumbler")) as { id: string };
    ctx.user = HEAD;
    for (const { id } of [first, other]) await ctx.store.actOnRedemption({ redemptionId: id, action: "approve", actor: "auto-approve" });
    const detail = () => html(Detail({ params: Promise.resolve({ id: first.id }) }));
    const focused = (request: string | string[]) => html(OrderQueuePage({ searchParams: Promise.resolve({ request }) }));
    for (const page of [await html(List({ searchParams: Promise.resolve({}) })), await detail()]) {
      expect(page).toContain(`class="button primary order-button" href="/admin/rewards/orders?request=${first.id}">Order gift`);
      expect(page).not.toContain("Order it in the Order queue");
      expect(page).toContain("Auto-approved");
    }
    const { default: Overview } = await import("@/app/admin/overview/page");
    ctx.store.redemptions.find((r) => r.id === first.id)!.requestedAt = new Date(0);
    expect(await html(Overview())).toContain(`href="/admin/rewards/orders?request=${first.id}">Order gift`);
    const all = vi.spyOn(ctx.store, "listRedemptions");
    const direct = vi.spyOn(ctx.store, "listDirectGifts");
    const page = await focused(first.id);
    expect(page).toContain("JBL Charge 6");
    expect(page).not.toContain(other.id);
    expect(page).toContain("All orders");
    expect(page).toContain("Claim it to buy it");
    expect(page).not.toContain('name="orderNumber"');
    await claim(first.id);
    const mine = await focused(first.id);
    expect(mine).toContain("Only admins and rewards managers see the store, order number and cost");
    for (const field of ["retailer", "orderNumber", "actualPaid"]) expect(mine, field).toMatch(new RegExp(`<input(?=[^>]*required)[^>]*name="${field}"`));
    all.mockClear();
    direct.mockClear();
    for (const bad of ["", "invalid", [first.id, other.id], "00000000-0000-0000-0000-000000000000"]) {
      const missing = await focused(bad);
      expect(missing).toContain("No order found");
      expect(missing).not.toContain("1 Example Street");
    }
    expect(all).not.toHaveBeenCalled();
    expect(direct).not.toHaveBeenCalled();
    expect(await actions.recordOrderAction(null, form({ id: first.id, retailer: "Amazon", orderNumber: "E2E-123", actualPaid: "139.95" }))).toMatchObject({ ok: true });
    expect(await detail()).toContain(`href="/admin/rewards/orders?request=${first.id}">Add tracking`);
    const ordered = await focused(first.id);
    expect(ordered).toContain("For Amazon");
    expect(ordered).toContain('name="trackingNumber"');
    expect(ordered).not.toContain(other.id);
    expect(await actions.shipOrderAction(null, form({ id: first.id, trackingCarrier: "Amazon", trackingNumber: "TBA0001", trackingUrl: "https://track.amazon.com/tracking/TBA0001", shareable: "on" }))).toMatchObject({ ok: true });
    expect(await focused(first.id)).toContain("Amazon TBA0001");
    expect((await ctx.store.getRedemption(other.id))!.status).toBe("approved");
  });
});
