import { DELIVERY, TOKEN } from "../delivery";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import type { Prize } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";

// MemoryStore mirrors the premium gift functions (kudos_record_price_check, kudos_decide_price_review,
// kudos_record_gift_order, kudos_ship_gift and the premium branch of kudos_request_redemption), so
// the demo and the page tests behave like the database (test/db/premium-gifts.test.ts).

const ADDRESS = DELIVERY;
const NOW = new Date("2026-11-25T10:00:00Z");

let store: MemoryStore;
let maya: string;

function premium(over: Partial<Prize> = {}): Prize {
  return {
    id: `gift-${Math.random().toString(36).slice(2)}`,
    type: "premium_gift",
    category: "premium_gifts",
    name: "Travel tumbler",
    description: "Keeps coffee hot.",
    brand: "Example Co",
    pointCost: 375,
    stock: null,
    isPublished: true,
    isArchived: false,
    isExample: false,
    sortOrder: 99,
    denominations: [],
    variants: [],
    images: [],
    createdAt: NOW,
    salePointCost: null,
    saleEndsAt: null,
    stockHidden: false,
    ...over,
  };
}

async function withSourcing(prize: Prize, regularCostCents = 3500) {
  store.prizes.push(prize);
  await store.savePrizeSourcing({ prizeId: prize.id, buyUrl: "https://shop.example.com/x", supplier: "Example Shop", buyNote: null, tier: null, compareCoins: null, notes: null, actor: "head@example.com" });
  await store.setRegularCost({ prizeId: prize.id, cents: regularCostCents, actor: "head@example.com" });
  return prize;
}

beforeEach(() => {
  store = MemoryStore.fromFakeData(buildFakeData(), NOW);
  store.now = () => NOW;
  maya = store.people.find((p) => p.email === "maya.cohen@example.com")!.id;
  store.ledger.push({ id: "top-up", kind: "adjust", personId: maya, amount: 5000, giverId: null, kudosId: null, redemptionId: null, reason: "Test", createdBy: "t", createdAt: NOW });
});

describe("MemoryStore: premium gifts", () => {
  it("checkout needs an address and is priced at the sale while it's on", async () => {
    const gift = await withSourcing(premium({ salePointCost: 300, saleEndsAt: new Date(NOW.getTime() + 60_000) }));
    await expect(store.requestRedemption({ personId: maya, prizeId: gift.id, denominationId: null, variantId: null, shipping: null })).rejects.toThrow(/shipping address is required/);
    const sale = await store.requestRedemption({ personId: maya, prizeId: gift.id, denominationId: null, variantId: null, shipping: ADDRESS });
    expect(sale.points).toBe(300);
    store.now = () => new Date(NOW.getTime() + 120_000);
    const regular = await store.requestRedemption({ personId: maya, prizeId: gift.id, denominationId: null, variantId: null, shipping: ADDRESS, requestKey: "later-checkout-00001" });
    expect(regular.points).toBe(375);
  });

  it("a price check records history, hides out-of-stock gifts and opens a review for a jump", async () => {
    const gift = await withSourcing(premium());
    const out = await store.recordPriceCheck({ prizeId: gift.id, observedCents: null, regularCents: null, stockStatus: "out_of_stock", onSale: false, source: null, checkedBy: "admin", actor: "head@example.com", note: null });
    expect(out.hidden).toBe(true);
    expect((await store.listPrizes()).some((p) => p.id === gift.id)).toBe(false);
    expect((await store.listPrizes({ includeHidden: true })).some((p) => p.id === gift.id)).toBe(true);
    await expect(store.requestRedemption({ personId: maya, prizeId: gift.id, denominationId: null, variantId: null, shipping: ADDRESS })).rejects.toThrow(/out of stock right now/);

    const jump = await store.recordPriceCheck({ prizeId: gift.id, observedCents: 4000, regularCents: null, stockStatus: "in_stock", onSale: false, source: null, checkedBy: "bot", actor: "price-bot", note: null });
    expect(jump.hidden).toBe(false);
    expect(jump.review).toMatchObject({ oldPoints: 375, newPoints: 430, status: "pending" });
    expect(store.prizes.find((p) => p.id === gift.id)!.pointCost).toBe(375);
    expect(await store.listPriceChecks({ prizeId: gift.id })).toHaveLength(2);
    const decided = await store.decidePriceReview({ reviewId: jump.review!.id, accept: true, actor: "head@example.com" });
    expect(decided.decided).toBe(true);
    expect(store.prizes.find((p) => p.id === gift.id)!.pointCost).toBe(430);
    expect((await store.getPrizeSourcing(gift.id))!.regularCostCents).toBe(4000);
    expect((await store.decidePriceReview({ reviewId: jump.review!.id, accept: false, actor: "x@example.com" })).decided).toBe(false);
  });

  it("order then ship: one spend, tracking saved, details admin-only in gift orders", async () => {
    const gift = await withSourcing(premium());
    const r = await store.requestRedemption({ personId: maya, prizeId: gift.id, denominationId: null, variantId: null, shipping: ADDRESS });
    const order = { kind: "request" as const, id: r.id };
    const buy = (orderNumber: string, actualPaidCents: number, actor = "head@example.com") =>
      store.recordPurchase({ ...order, retailer: "Example Shop", orderNumber, actualPaidCents, overPriceOk: false, token: TOKEN(1), actor });
    await expect(store.claimOrder({ ...order, actor: "head@example.com", actorPersonId: null })).rejects.toThrow(PointsRuleError);
    await store.actOnRedemption({ redemptionId: r.id, action: "approve", actor: "head@example.com" });
    await expect(buy("A1", 3745)).rejects.toThrow(/Claim it first/);
    await store.claimOrder({ ...order, actor: "head@example.com", actorPersonId: null });
    const ordered = await buy(" A1 ", 3745);
    expect(ordered).toMatchObject({ ordered: true, redemption: { status: "ordered" }, order: { orderNumber: "A1", actualPaidCents: 3745 } });
    // A second "Mark ordered" keeps the first order.
    expect(await buy("A2", 3800, "other@example.com")).toMatchObject({ ordered: false, recorded: false, order: { orderNumber: "A1", actualPaidCents: 3745 } });
    expect(store.ledger.filter((e) => e.redemptionId === r.id && e.kind === "spend")).toHaveLength(1);
    const shipped = await store.shipOrder({ ...order, carrier: "UPS", trackingUrl: null, trackingNumber: "1Z999", actor: "head@example.com" });
    expect(shipped).toMatchObject({ shipped: true, redemption: { status: "shipped", trackingNumber: "1Z999", trackingCarrier: "UPS" } });
    expect((await store.listGiftOrders({ redemptionIds: [r.id] }))[0]).toMatchObject({ orderNumber: "A1", actualPaidCents: 3745 });
  });

  it("a waiting review goes stale when the price goes back; a price too big for points is refused", async () => {
    const gift = await withSourcing(premium());
    const jump = await store.recordPriceCheck({ prizeId: gift.id, observedCents: 4000, regularCents: null, stockStatus: "in_stock", onSale: false, source: null, checkedBy: "bot", actor: "bot", note: null });
    await store.recordPriceCheck({ prizeId: gift.id, observedCents: 3500, regularCents: null, stockStatus: "in_stock", onSale: false, source: null, checkedBy: "bot", actor: "bot", note: null });
    expect(store.priceReviews.find((r) => r.id === jump.review!.id)!.status).toBe("superseded");
    const checks = store.priceChecks.length;
    await expect(store.recordPriceCheck({ prizeId: gift.id, observedCents: 99_999_999, regularCents: null, stockStatus: "out_of_stock", onSale: false, source: null, checkedBy: "bot", actor: "bot", note: null })).rejects.toThrow(/1,000,000 points/);
    expect(store.priceChecks.length).toBe(checks);
  });

  it("a sale must be below the regular points; points can't go under a running sale", async () => {
    const gift = await withSourcing(premium());
    await expect(store.setPrizeSale(gift.id, { salePointCost: 375, saleEndsAt: null })).rejects.toThrow(/prizes_sale_check/);
    await store.setPrizeSale(gift.id, { salePointCost: 300, saleEndsAt: null });
    await expect(store.setGiftPoints({ prizeId: gift.id, points: 300, reason: "x", actor: "a@example.com" })).rejects.toThrow(/Its sale is 300 points/);
    await store.setPrizeSale(gift.id, { salePointCost: null, saleEndsAt: new Date() });
    expect(store.prizes.find((p) => p.id === gift.id)).toMatchObject({ salePointCost: null, saleEndsAt: null });
  });
});
