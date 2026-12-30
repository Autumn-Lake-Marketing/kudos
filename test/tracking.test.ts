/** Carrier links, what an admin may enter as tracking, the public page's data, prices, and Amazon's hosts. */
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { PrizeSourcing } from "@/lib/domain/types";
import { AMAZON_REDIRECT_REASON, isAmazonHost, isAmazonUrl, isPrivateAmazonLink, soldOnAmazon } from "@/lib/premium/amazon";
import { knownCost, overPriceCents, overPriceText, pointsValueCents } from "@/lib/premium/price-value";
import { trackingText } from "@/lib/premium/queue";
import { hashStatusToken, newStatusToken, statusForToken, statusPageOf } from "@/lib/premium/status-link";
import { carrierUrl, parseTracking, trackingLink, trackingLinkLabel } from "@/lib/premium/tracking";

const form = (patch: Partial<Parameters<typeof parseTracking>[0]>) => parseTracking({ carrier: "UPS", number: "", url: "", shareable: false, ...patch });

describe("carrier links", () => {
  it("USPS, UPS and FedEx from the number, encoded; none for Amazon, others or no number", () => {
    expect(carrierUrl("USPS", "9400 1000 0000")).toBe("https://tools.usps.com/go/TrackConfirmAction?tLabels=940010000000");
    expect(carrierUrl("UPS", "1Z999")).toBe("https://www.ups.com/track?tracknum=1Z999");
    expect(carrierUrl("FedEx", "12&x=1#")).toBe("https://www.fedex.com/fedextrack/?trknbr=12%26x%3D1%23");
    for (const [c, n] of [["Amazon", "TBA1"], ["Other", "1"], ["UPS", ""], ["Example Post", "1"], [null, "1"]] as const) expect(carrierUrl(c, n)).toBeNull();
  });

  it("an admin's link comes first; older orders written “ups” still get one", () => {
    expect(trackingLink({ trackingCarrier: "UPS", trackingNumber: "1Z", trackingUrl: "https://t.example.com/1" })).toBe("https://t.example.com/1");
    expect(trackingLink({ trackingCarrier: "ups", trackingNumber: "1Z", trackingUrl: null })).toContain("ups.com");
    expect(trackingLink({ trackingCarrier: "Other", trackingNumber: "1", trackingUrl: "javascript:alert(1)" })).toBeNull();
    expect([trackingLinkLabel({ trackingCarrier: "UPS" }), trackingLinkLabel({ trackingCarrier: "Other" }), trackingLinkLabel({ trackingCarrier: null })]).toEqual(["Track with UPS", "Track the package", "Track the package"]);
    expect(trackingText({ trackingCarrier: "Other", trackingNumber: "AB1" })).toBe("AB1");
  });
});

describe("what an admin may enter", () => {
  it("a number alone for the big three; a link needs the shareable tick", () => {
    expect(form({ number: " 1Z999 " })).toEqual({ ok: true, tracking: { carrier: "UPS", trackingNumber: "1Z999", trackingUrl: null } });
    expect(form({ url: "https://t.example.com/a|b", shareable: true })).toMatchObject({ ok: true, tracking: { trackingUrl: "https://t.example.com/a%7Cb" } });
    expect(form({ url: "https://t.example.com/a" })).toMatchObject({ ok: false, message: expect.stringContaining("shareable") });
  });

  it("no carrier, nothing entered, a number alone for Amazon or others", () => {
    expect(form({ carrier: "", number: "1Z999" })).toMatchObject({ ok: false, message: "Pick the carrier." });
    expect(form({})).toMatchObject({ ok: false });
    for (const carrier of ["Amazon", "Other"]) expect(form({ carrier, number: "TBA1234" }), carrier).toMatchObject({ ok: false, message: expect.stringContaining("anyone can open") });
  });

  it("refuses unsafe links and Amazon's private pages, takes its shared ones", () => {
    for (const url of ["http://t.example.com", "javascript:alert(1)", "data:text/html,x", "https://user:pw@t.example.com/", "not a link"]) expect(form({ carrier: "Other", url, shareable: true }), url).toMatchObject({ ok: false });
    const orders = [
      "https://www.amazon.com/gp/your-account/order-details?orderID=112-1234567-1234567",
      "https://www.amazon.com/progress-tracker/package/ref=ppx?itemId=x",
      "https://www.amazon.com/your-orders/orders",
      "https://www.amazon.co.uk/gp/css/order-history",
      "https://www.amazon.com/progress-tracker/package/share?orderId=112-1234567-1234567",
      "https://smile.amazon.com./gp/x",
    ];
    for (const url of orders) expect(form({ carrier: "Amazon", url, shareable: true }), url).toMatchObject({ ok: false, message: expect.stringContaining("private Amazon page") });
    for (const url of ["https://track.amazon.com/tracking/TBA0001", "https://a.co/d/abc123", "https://www.amazon.com/progress-tracker/package/share?token=abc"]) expect(form({ carrier: "Amazon", url, shareable: true }), url).toMatchObject({ ok: true });
    expect(isPrivateAmazonLink("https://t.example.com/your-orders")).toBe(false);
  });
});

describe("the public page's data", () => {
  const at = new Date("2026-12-27T10:00:00Z");
  const base = { firstName: "Pat", item: "Tumbler", orderedAt: at, shippedAt: null, deliveredAt: null, trackingUrl: null, trackingNumber: "1Z999", trackingCarrier: "UPS" };

  it("no carrier link before it ships; then the link and never the number itself as a field", () => {
    expect(statusPageOf(base)).toEqual({ firstName: "Pat", item: "Tumbler", stages: [{ label: "Ordered", at, done: true }, { label: "Shipped", at: null, done: false }, { label: "Delivered", at: null, done: false }], tracking: null });
    expect(statusPageOf({ ...base, shippedAt: at }).tracking).toEqual({ url: "https://www.ups.com/track?tracknum=1Z999", label: "Track with UPS" });
  });

  it("a private Amazon page is left out whatever was saved; the carrier's own link stays", () => {
    const trackingUrl = "https://www.amazon.com/gp/your-account/order-details?orderID=111-2223334-5556667";
    expect(statusPageOf({ ...base, shippedAt: at, trackingUrl }).tracking?.url).toBe("https://www.ups.com/track?tracknum=1Z999");
    expect(statusPageOf({ ...base, shippedAt: at, trackingUrl, trackingCarrier: "Amazon" }).tracking).toBeNull();
  });

  it("tokens are 32 random bytes, looked up by hash; malformed ones never reach the database", async () => {
    const [a, b] = [newStatusToken(), newStatusToken()];
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    const asked: string[] = [];
    const reader = { getPublicStatus: async (hash: string) => (asked.push(hash), hash === hashStatusToken(a) ? base : null) };
    expect(await statusForToken(reader, a)).toMatchObject({ firstName: "Pat" });
    expect(await statusForToken(reader, b)).toBeNull();
    for (const bad of ["", "x", `${a}x`, `${a.slice(0, 42)}/`, "../../admin"]) expect(await statusForToken(reader, bad), bad).toBeNull();
    expect(asked).toEqual([hashStatusToken(a), hashStatusToken(b)]);
  });
});

describe("price against points", () => {
  it("300 points are $30.00: $30.00 is fine, $30.01 is a cent over", () => {
    expect(pointsValueCents(300)).toBe(3000);
    expect([overPriceCents(3000, 3000), overPriceCents(3001, 3000), overPriceCents(1, null)]).toEqual([0, 1, 0]);
    expect(overPriceText(1, 3000)).toBe("That's $0.01 more than its points are worth ($30.00).");
  });

  it("the known cost is today's price (or the regular one) with shipping when it's known", () => {
    expect(knownCost({ currentCostCents: 2900, regularCostCents: 3500, shippingCents: 599 })).toEqual({ cents: 3499, withShipping: true });
    expect(knownCost({ currentCostCents: null, regularCostCents: 3500, shippingCents: null })).toEqual({ cents: 3500, withShipping: false });
    expect(knownCost({ currentCostCents: null, regularCostCents: null, shippingCents: 599 })).toBeNull();
  });
});

describe("Amazon's hosts", () => {
  it("its stores, subdomains and short links, any case, with a root dot", () => {
    for (const host of ["amazon.com", "www.amazon.com", "smile.amazon.co.uk", "AMAZON.DE", "amazon.com.au", "amazon.co.jp", "amazon.com.", "amzn.to", "amzn.com", "amzn.eu", "a.co", "www.a.co"]) expect(isAmazonHost(host), host).toBe(true);
    for (const host of ["amazonia-books.example.com", "notamazon.com", "amazon.example.com", "amazon.com.evil.example", "shop.example.com", "ba.co", "a.company", "myamzn.to"]) expect(isAmazonHost(host), host).toBe(false);
  });

  it("links by their parsed host, never by their text", () => {
    expect(isAmazonUrl("https://WWW.Amazon.com:443/dp/1")).toBe(true);
    expect(isAmazonUrl("https://x@amazon.com/")).toBe(true);
    for (const link of ["https://shop.example.com/amazon.com/x", "https://shop.example.com/?u=https://amazon.com", "amazon.com", "", null]) expect(isAmazonUrl(link), String(link)).toBe(false);
  });

  it("a link found to lead there counts, until someone changes the buying details", () => {
    const at = new Date("2026-12-27T03:00:00Z");
    const s = { buyUrl: "https://short.example.com/x", botResult: "manual", botNote: AMAZON_REDIRECT_REASON, botCheckedAt: at, updatedAt: at } as PrizeSourcing;
    expect(soldOnAmazon(s)).toBe(true);
    expect(soldOnAmazon({ ...s, updatedAt: new Date(at.getTime() + 1) })).toBe(false);
    expect(soldOnAmazon({ ...s, botNote: "The store blocked the check (HTTP 403)." })).toBe(false);
    expect(soldOnAmazon(null)).toBe(false);
  });
});

describe("the memory store's links (as the database's)", () => {
  let store: MemoryStore;
  beforeEach(() => {
    store = new MemoryStore();
  });
  it("an unknown order has none", async () => {
    expect(await store.statusLink({ kind: "request", id: "x", token: newStatusToken(), replace: false, personId: null })).toBeNull();
    expect(await store.getPublicStatus("x")).toBeNull();
  });
});
