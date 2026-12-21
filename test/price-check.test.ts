/**
 * The daily price and shipping check (/api/cron/price-check): reading saved store pages
 * (test/fixtures/price-pages), fetching safely, and what gets recorded. No live network: fetch and
 * DNS are always fakes here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { fetchProductPage, isPrivateAddress, PRICE_CHECK_USER_AGENT, type PageResult } from "@/lib/premium/fetch-page";
import { priceToCents, readProductPage } from "@/lib/premium/price-page";
import { botCheckOf, runPriceCheck, shippingNote } from "@/lib/premium/price-check";
import { needsManualCheck } from "@/lib/points/premium";

const page = (name: string) => readFileSync(path.resolve(import.meta.dirname, "fixtures", "price-pages", `${name}.html`), "utf8");
const URL_ = "https://shop.example.com/products/tumbler";

describe("reading a product page", () => {
  it("JSON-LD: price, stock and the cheapest US shipping (other countries' rates left out)", () => {
    expect(readProductPage(page("jsonld-product"), URL_)).toEqual({ ok: true, facts: { priceCents: 3750, listCents: null, stock: "in_stock", shippingCents: 599 } });
  });

  it("JSON-LD graph with references: the sale price, its list price, and free shipping", () => {
    expect(readProductPage(page("jsonld-sale-graph"), "https://audio.example.com/speaker")).toEqual({ ok: true, facts: { priceCents: 9995, listCents: 12995, stock: "in_stock", shippingCents: 0 } });
  });

  it("sold out, with no price", () => {
    expect(readProductPage(page("jsonld-sold-out"), "https://mugs.example.com/m")).toEqual({ ok: true, facts: { priceCents: null, listCents: null, stock: "out_of_stock", shippingCents: null } });
  });

  it("variants: the one the link is for; several prices and no way to tell is for an admin", () => {
    expect(readProductPage(page("jsonld-variants"), "https://shop.example.com/p/belt-bag?color=black")).toMatchObject({ ok: true, facts: { priceCents: 3800, stock: "out_of_stock" } });
    expect(readProductPage(page("jsonld-variants"), "https://www.shop.example.com/p/belt-bag/?color=pink")).toMatchObject({ ok: true, facts: { priceCents: 2900, stock: "in_stock" } });
    expect(readProductPage(page("jsonld-variants"), "https://shop.example.com/p/belt-bag")).toEqual({ ok: false, reason: "The page lists several prices ($29.00 to $38.00)." });
  });

  it("Open Graph product tags, when the JSON-LD can't be read; shipping is never made up", () => {
    expect(readProductPage(page("open-graph"), "https://m.example.com/x")).toEqual({ ok: true, facts: { priceCents: 119900, listCents: null, stock: "in_stock", shippingCents: null } });
  });

  it("a robot check, and a page whose price is only in its text, are for an admin", () => {
    expect(readProductPage(page("robot-check"), URL_)).toEqual({ ok: false, reason: "The store showed a robot check instead of the page." });
    expect(readProductPage(page("no-price"), URL_)).toEqual({ ok: false, reason: "The page has no price the check can read." });
  });

  const offer = (offers: unknown, extra: Record<string, unknown> = {}) => `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", ...extra, offers })}</script>`;

  it("another currency, a price range and an open-ended “from” price aren't taken as the price", () => {
    expect(readProductPage(offer({ price: 35, priceCurrency: "EUR" }), URL_)).toEqual({ ok: false, reason: "The page's price is in EUR, not US dollars." });
    expect(readProductPage(offer({ "@type": "AggregateOffer", lowPrice: 20, highPrice: 35, priceCurrency: "USD" }), URL_)).toMatchObject({ ok: false, reason: expect.stringContaining("several prices") });
    expect(readProductPage(offer({ "@type": "AggregateOffer", lowPrice: 20, offerCount: 7, priceCurrency: "USD" }), URL_).ok).toBe(false);
    expect(readProductPage(offer({ "@type": "AggregateOffer", lowPrice: 35, highPrice: 35, priceCurrency: "USD", availability: "InStock" }), URL_)).toMatchObject({ ok: true, facts: { priceCents: 3500, stock: "in_stock" } });
  });

  it("sizes at one price: in stock while any is, sold out only when all are; pre-order says nothing", () => {
    const sizes = (...stock: string[]) => offer(stock.map((s) => ({ price: 35, priceCurrency: "USD", availability: `https://schema.org/${s}` })));
    expect(readProductPage(sizes("OutOfStock", "InStock"), URL_)).toMatchObject({ facts: { stock: "in_stock" } });
    expect(readProductPage(sizes("OutOfStock", "SoldOut"), URL_)).toMatchObject({ facts: { stock: "out_of_stock" } });
    expect(readProductPage(sizes("OutOfStock", "PreOrder"), URL_)).toMatchObject({ facts: { stock: "unknown" } });
    expect(readProductPage(sizes("Discontinued"), URL_)).toMatchObject({ facts: { stock: "discontinued" } });
  });

  it("other products on the page (recommendations) never give the price", () => {
    const html = offer({ price: 35, priceCurrency: "USD" }, { url: URL_ }) + offer({ price: 9, priceCurrency: "USD" }, { url: "https://shop.example.com/products/straw" });
    expect(readProductPage(html, `${URL_}?utm_source=x`)).toMatchObject({ ok: true, facts: { priceCents: 3500 } });
    const unnamed = offer({ price: 35, priceCurrency: "USD" }) + offer({ price: 9, priceCurrency: "USD" });
    expect(readProductPage(unnamed, URL_).ok).toBe(false);
  });

  it("a shipping rate for one state only isn't our shipping", () => {
    const html = offer({ price: 35, priceCurrency: "USD", shippingDetails: { shippingRate: { value: 45, currency: "USD" }, shippingDestination: { addressCountry: "US", addressRegion: ["AK", "HI"] } } });
    expect(readProductPage(html, URL_)).toMatchObject({ facts: { shippingCents: null } });
  });

  it("prices as stores write them", () => {
    expect(["35", 35, "$35.00", "1,299.99", "USD 12.5", "19.990"].map((v) => priceToCents(v))).toEqual([3500, 3500, 3500, 129999, 1250, 1999]);
    expect([0, "0.00", "free", "", null, "-5", "12-15", "1e9", {}].map((v) => priceToCents(v))).toEqual(Array(9).fill(null));
    expect(priceToCents("0.00", true)).toBe(0);
  });
});

describe("fetching a page", () => {
  const publicDns = async () => ["93.184.216.34"];
  const html = (body = "<html></html>", init: ResponseInit = {}) => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, ...init });

  it("one plain GET that says who it is", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => html("<title>hi</title>"));
    expect(await fetchProductPage(URL_, { fetchImpl, resolve: publicDns })).toEqual({ ok: true, html: "<title>hi</title>", url: URL_ });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const init = fetchImpl.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get("user-agent")).toBe(PRICE_CHECK_USER_AGENT);
    expect(init).toMatchObject({ redirect: "manual", cache: "no-store" });
  });

  it("blocked or gone: why, and no second try", async () => {
    for (const [status, reason] of [
      [403, "The store blocked the check (HTTP 403)."],
      [429, "The store blocked the check (HTTP 429)."],
      [503, "The store blocked the check (HTTP 503)."],
      [404, "The page is gone (HTTP 404): the link may be old, or the item discontinued."],
      [500, "The store answered with an error (HTTP 500)."],
    ] as const) {
      const fetchImpl = vi.fn<typeof fetch>(async () => html("no", { status }));
      expect(await fetchProductPage(URL_, { fetchImpl, resolve: publicDns })).toEqual({ ok: false, reason });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("follows a few redirects, checking each address", async () => {
    const hops: Record<string, string> = { [URL_]: "/products/tumbler-2", "https://shop.example.com/products/tumbler-2": "https://www.shop.example.com/t2" };
    const fetchImpl = vi.fn<typeof fetch>(async (input) => (hops[String(input)] ? new Response(null, { status: 301, headers: { location: hops[String(input)]! } }) : html("ok")));
    expect(await fetchProductPage(URL_, { fetchImpl, resolve: publicDns })).toEqual({ ok: true, html: "ok", url: "https://www.shop.example.com/t2" });
    const loop = vi.fn<typeof fetch>(async () => new Response(null, { status: 302, headers: { location: URL_ } }));
    expect(await fetchProductPage(URL_, { fetchImpl: loop, resolve: publicDns })).toEqual({ ok: false, reason: "The store kept redirecting the check." });
    expect(loop).toHaveBeenCalledTimes(5);
  });

  it("never leaves the public web: http, IP addresses, local names, private DNS answers and redirects to them are refused", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => html());
    const bad = { ok: false, reason: "The buy link isn't a public web address." };
    for (const link of ["http://shop.example.com/", "https://127.0.0.1/", "https://[::1]/", "https://2130706433/", "https://localhost/", "https://db.internal/", "https://user:pw@shop.example.com/", "https://shop.example.com:8443/"]) {
      expect(await fetchProductPage(link, { fetchImpl, resolve: publicDns }), link).toEqual(bad);
    }
    expect(await fetchProductPage(URL_, { fetchImpl, resolve: async () => ["93.184.216.34", "10.0.0.5"] })).toEqual(bad);
    expect(fetchImpl).not.toHaveBeenCalled();
    const redirect = vi.fn<typeof fetch>(async () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest/meta-data" } }));
    expect(await fetchProductPage(URL_, { fetchImpl: redirect, resolve: publicDns })).toEqual(bad);
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it("private address ranges", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "2001:db8::1", "not-an-ip"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:93.184.216.34"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("stops at the size cap, a slow store and a broken connection", async () => {
    const endless = () => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1024).fill(65)) }), { headers: { "content-type": "text/html" } });
    const big = await fetchProductPage(URL_, { fetchImpl: async () => endless(), resolve: publicDns, maxBytes: 10_000 });
    expect(big).toMatchObject({ ok: true });
    expect((big as { html: string }).html).toHaveLength(10_000);
    const slow: typeof fetch = (_url, init) => new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
    expect(await fetchProductPage(URL_, { fetchImpl: slow, resolve: publicDns, timeoutMs: 20 })).toEqual({ ok: false, reason: "The store took too long to answer." });
    const broken: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await fetchProductPage(URL_, { fetchImpl: broken, resolve: publicDns })).toEqual({ ok: false, reason: "The store couldn't be reached." });
    expect(await fetchProductPage(URL_, { fetchImpl: async () => html("%PDF", { headers: { "content-type": "application/pdf" } }), resolve: publicDns })).toEqual({ ok: false, reason: "The buy link isn't a web page." });
  });
});

describe("the daily run", () => {
  const NOW = new Date("2026-12-22T03:00:00Z");
  let store: MemoryStore;
  const pages = new Map<string, PageResult | Error>();
  const visited: string[] = [];
  const fetchPage = async (url: string) => {
    visited.push(url);
    const found = pages.get(url);
    if (found instanceof Error) throw found;
    return found ?? { ok: false as const, reason: "The store blocked the check (HTTP 403)." };
  };
  const run = (options: Partial<Parameters<typeof runPriceCheck>[1]> = {}) => runPriceCheck({ store, fetchPage }, { now: store.now(), ...options });
  const ld = (price: number, extra: Record<string, unknown> = {}): PageResult => ({
    ok: true,
    url: "https://shop.example.com/x",
    html: `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", offers: { price, priceCurrency: "USD", availability: "InStock", ...extra } })}</script>`,
  });
  const shipping = (value: number) => ({ shippingDetails: { shippingRate: { value, currency: "USD" } } });

  /** A published gift at $42.00 (450 points) with a buy link, unless told otherwise. */
  async function gift(name: string, options: { published?: boolean; url?: string | null } = {}) {
    const prize = await store.savePrize(null, { type: "premium_gift", category: "premium_gifts", name, description: "", brand: "B", pointCost: 450, stock: null, isPublished: options.published ?? true, denominations: [], variants: [] });
    const buyUrl = options.url === undefined ? `https://shop.example.com/${name}` : options.url;
    await store.savePrizeSourcing({ prizeId: prize.id, buyUrl, supplier: "Example", buyNote: null, tier: null, compareCoins: null, notes: null, actor: "admin@example.com" });
    await store.setRegularCost({ prizeId: prize.id, cents: 4200, actor: "admin@example.com" });
    return prize.id;
  }
  const points = (id: string) => store.prizes.find((p) => p.id === id)!.pointCost;
  const src = async (id: string) => (await store.getPrizeSourcing(id))!;

  beforeEach(() => {
    store = new MemoryStore();
    store.now = () => NOW;
    pages.clear();
    visited.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("visits only published, unarchived premium gifts with a buy link (hidden for stock too)", async () => {
    const shown = await gift("shown");
    await gift("draft", { published: false });
    await gift("no-link", { url: null });
    const archived = await gift("archived");
    store.prizes.find((p) => p.id === archived)!.isArchived = true;
    const hidden = await gift("hidden");
    store.prizes.find((p) => p.id === hidden)!.stockHidden = true;
    pages.set("https://shop.example.com/shown", ld(42)).set("https://shop.example.com/hidden", ld(42));
    expect(await run()).toMatchObject({ status: "checked", read: 2, manual: 0, reviews: 0, left: 0, errors: [] });
    expect(visited.sort()).toEqual(["https://shop.example.com/hidden", "https://shop.example.com/shown"]);
    // Back in stock: shown again, as with an admin's check.
    expect(store.prizes.find((p) => p.id === hidden)!.stockHidden).toBe(false);
    expect((await store.listPriceChecks({ prizeId: shown }))[0]).toMatchObject({ checkedBy: "bot", actor: "price-check", observedCents: 4200, source: "https://shop.example.com/shown", note: "No shipping cost on the page." });
  });

  it("a price over the threshold opens a review as the bot; points and the regular cost don't move, however often it runs", async () => {
    const id = await gift("tumbler");
    pages.set("https://shop.example.com/tumbler", ld(60));
    expect(await run()).toMatchObject({ read: 1, reviews: 1 });
    expect(points(id)).toBe(450);
    expect(await src(id)).toMatchObject({ regularCostCents: 4200, currentCostCents: 6000 });
    const [review] = await store.listPriceReviews({ statuses: ["pending"] });
    expect(review).toMatchObject({ prizeId: id, oldCostCents: 4200, newCostCents: 6000, oldPoints: 450, newPoints: 645 });
    // The next days: the same review waits, no pile of new ones.
    for (let day = 1; day <= 3; day++) {
      store.now = () => new Date(NOW.getTime() + day * 86_400_000);
      expect(await run()).toMatchObject({ read: 1, reviews: 0 });
    }
    expect(await store.listPriceReviews()).toEqual([review]);
    expect(points(id)).toBe(450);
    // Dismissed: the same price doesn't come back. Only an admin's Accept changes points.
    await store.decidePriceReview({ reviewId: review!.id, accept: false, actor: "admin@example.com" });
    store.now = () => new Date(NOW.getTime() + 5 * 86_400_000);
    expect(await run()).toMatchObject({ reviews: 0 });
    pages.set("https://shop.example.com/tumbler", ld(65));
    store.now = () => new Date(NOW.getTime() + 6 * 86_400_000);
    expect(await run()).toMatchObject({ reviews: 1 });
    expect(points(id)).toBe(450);
    const [next] = await store.listPriceReviews({ statuses: ["pending"] });
    await store.decidePriceReview({ reviewId: next!.id, accept: true, actor: "admin@example.com" });
    expect(points(id)).toBe(700);
  });

  it("a small move is kept in the history only", async () => {
    const id = await gift("small");
    pages.set("https://shop.example.com/small", ld(42.01));
    expect(await run()).toMatchObject({ read: 1, reviews: 0 });
    expect(await src(id)).toMatchObject({ regularCostCents: 4200, currentCostCents: 4201 });
  });

  it("a blocked page, a broken one and a crash are for an admin, and the rest of the run goes on", async () => {
    const [blocked, robot, crash, fine] = [await gift("blocked"), await gift("robot"), await gift("crash"), await gift("fine")];
    await store.recordPriceCheck({ prizeId: blocked, observedCents: 4200, regularCents: null, stockStatus: "in_stock", onSale: false, source: "looked", checkedBy: "admin", actor: "admin@example.com", note: null });
    pages.set("https://shop.example.com/robot", { ok: true, html: page("robot-check"), url: "https://shop.example.com/robot" });
    pages.set("https://shop.example.com/crash", new Error("boom"));
    pages.set("https://shop.example.com/fine", ld(42));
    expect(await run()).toEqual({ status: "checked", read: 1, manual: 2, reviews: 0, shippingChanged: 0, left: 0, errors: [`${crash}: boom`] });
    // What the admin saw stays; the history and the shelf say why the bot couldn't.
    expect(await src(blocked)).toMatchObject({ stockStatus: "in_stock", priceSource: "looked", lastCheckedAt: NOW, botResult: "manual", botNote: "The store blocked the check (HTTP 403).", botCheckedAt: NOW });
    expect(await src(robot)).toMatchObject({ botResult: "manual", botNote: "The store showed a robot check instead of the page.", lastCheckedAt: null });
    expect((await store.listPriceChecks({ prizeId: robot }))[0]).toMatchObject({ stockStatus: "unknown", checkedBy: "bot", observedCents: null });
    expect(await src(fine)).toMatchObject({ botResult: "ok", botNote: null });
    expect((await store.listPrizes()).map((p) => p.id).sort()).toEqual([blocked, robot, crash, fine].sort());
  });

  it("shipping that goes from free to paid (or back) is flagged; one that isn't on the page is never made up", async () => {
    const id = await gift("ship");
    const day = async (n: number, p: PageResult) => {
      store.now = () => new Date(NOW.getTime() + n * 86_400_000);
      pages.set("https://shop.example.com/ship", p);
      return run();
    };
    expect(await day(0, ld(42, shipping(0)))).toMatchObject({ shippingChanged: 0 });
    expect(await day(1, ld(42))).toMatchObject({ shippingChanged: 0 });
    expect(await day(2, ld(42, shipping(6.99)))).toMatchObject({ shippingChanged: 1, reviews: 0 });
    expect(await src(id)).toMatchObject({ shippingCents: 699, shippingWasCents: 0 });
    expect((await store.listPriceChecks({ prizeId: id })).map((c) => c.note)).toEqual(["Shipping $6.99.", "No shipping cost on the page.", "Free shipping."]);
    expect(await store.ackShippingChange({ prizeId: id, seenCents: 0, actor: "admin@example.com" })).toBe(false);
    expect(await store.ackShippingChange({ prizeId: id, seenCents: 699, actor: "admin@example.com" })).toBe(true);
    expect(await src(id)).toMatchObject({ shippingCents: 699, shippingWasCents: null });
    expect(points(id)).toBe(450);
  });

  it("an admin's “discontinued” isn't undone by a page that says in stock", async () => {
    const id = await gift("gone");
    await store.recordPriceCheck({ prizeId: id, observedCents: null, regularCents: null, stockStatus: "discontinued", onSale: false, source: null, checkedBy: "admin", actor: "admin@example.com", note: null });
    pages.set("https://shop.example.com/gone", ld(42));
    expect(await run()).toMatchObject({ read: 0, manual: 1 });
    expect(store.prizes.find((p) => p.id === id)!.stockHidden).toBe(true);
    expect(await src(id)).toMatchObject({ stockStatus: "discontinued", botNote: expect.stringContaining("discontinued") });
  });

  it("a price the rules refuse goes to an admin too", async () => {
    const id = await gift("typo");
    pages.set("https://shop.example.com/typo", ld(999_999));
    expect(await run()).toMatchObject({ read: 0, manual: 1, errors: [] });
    expect(await src(id)).toMatchObject({ botResult: "manual", botNote: expect.stringContaining("1,000,000 points"), currentCostCents: null });
  });

  it("starts nothing after its time budget, a few at a time; what's left goes first the next time; a second run the same day does nothing", async () => {
    const ids = [];
    for (const n of ["a", "b", "c", "d"]) {
      ids.push(await gift(n));
      pages.set(`https://shop.example.com/${n}`, ld(42));
    }
    let t = 0;
    const clock = () => (t += 10_000);
    expect(await run({ clock, budgetMs: 25_000, concurrency: 1 })).toMatchObject({ read: 2, left: 2 });
    const first = [...visited];
    visited.length = 0;
    expect(await run()).toMatchObject({ read: 2, left: 0 });
    expect(visited.some((u) => first.includes(u))).toBe(false);
    expect(await run()).toMatchObject({ status: "nothing-due", read: 0 });
  });

  it("what a check records, from a page alone", () => {
    const sourcing = { prizeId: "g", stockStatus: "in_stock" as const, buyUrl: URL_ };
    expect(botCheckOf(sourcing, { ok: true, html: page("jsonld-sale-graph"), url: URL_ })).toEqual({ prizeId: "g", result: "ok", observedCents: 9995, regularCents: 12995, stockStatus: "in_stock", onSale: true, shippingCents: 0, source: URL_, note: "Free shipping." });
    expect(shippingNote(null)).toBe("No shipping cost on the page.");
  });
});

describe("which gifts need a manual check", () => {
  const now = new Date("2026-12-22T03:00:00Z");
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
  it("the ones the daily check can't read, until someone records a price (good for a week)", () => {
    expect(needsManualCheck({ botResult: "manual", lastCheckedAt: null }, now)).toBe(true);
    expect(needsManualCheck({ botResult: "manual", lastCheckedAt: days(27) }, now)).toBe(true);
    expect(needsManualCheck({ botResult: "manual", lastCheckedAt: days(2) }, now)).toBe(false);
    expect(needsManualCheck({ botResult: "ok", lastCheckedAt: days(27) }, now)).toBe(false);
    expect(needsManualCheck({ lastCheckedAt: null }, now)).toBe(false);
    expect(needsManualCheck(null, now)).toBe(false);
  });
});
