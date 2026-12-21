import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { clearCatalogCache, loadCatalog } from "@/lib/fulfillment/tremendous/catalog";
import { toCatalogProduct, type CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { catalogPrizeId, planCatalogSync, storedGroup } from "@/lib/fulfillment/tremendous/sync-plan";
import { DENOMINATION_ROWS } from "@/lib/points/prize-form";
import { massHideMessage, SYNC_EMPTY_MESSAGE, SYNC_NEEDS_RATE_NOTE, SYNC_OFF_MESSAGE, syncMessage, syncTremendousCatalog } from "@/lib/fulfillment/tremendous/sync";
import { FAKE_KEY, FakeTremendous, TREMENDOUS_ON, type FakeProduct } from "./fake-tremendous";

// The full catalog sync (rules a-e of the brief), against the fake Tremendous as fetchImpl.

const img = (name: string) => [{ src: `https://images.example.com/fake/${name}.png`, type: "card" as const, content_type: "image/png" }];
const product = (p: Partial<FakeProduct> & Pick<FakeProduct, "id" | "name">): FakeProduct => ({
  description: `${p.name} (an example).`,
  category: "merchant_card",
  subcategory: "food_and_drink",
  disclosure: "",
  currency_codes: ["USD"],
  countries: [{ abbr: "US" }],
  skus: [{ min: 5, max: 100, currency_code: "USD" }],
  images: img(p.id.toLowerCase()),
  ...p,
});

/** A catalogue with every case: ranges, set values, outside the US, cash-outs, charities, no amounts, no USD. */
function catalog(): FakeProduct[] {
  return [
    product({ id: "FAKECOFFEE1", name: "Example Coffee eGift", skus: [{ min: 5, max: 100, currency_code: "USD" }] }),
    product({ id: "FAKEBOOKS01", name: "Example Books", subcategory: "entertainment", skus: [{ min: 10, max: 50, currency_code: "USD" }, { min: 75, max: 75, currency_code: "USD" }] }),
    product({ id: "FAKEVISA001", name: "Example Prepaid Card", category: "visa_card", subcategory: undefined, skus: [{ min: 1, max: 2000, currency_code: "USD" }] }),
    product({
      id: "FAKESETS001",
      name: "Example Shoes",
      subcategory: "fashion",
      skus: [
        { min: 50, max: 50, currency_code: "USD" },
        { min: 10, max: 10, currency_code: "USD" },
        { min: 12.34, max: 12.34, currency_code: "USD" },
        { min: 25, max: 25, currency_code: "USD" },
      ],
    }),
    product({ id: "FAKEWORLD01", name: "Example World Card", countries: [{ abbr: "CA" }, { abbr: "us" }] }),
    product({ id: "FAKENOLIST1", name: "Example Anywhere Card", countries: [] }),
    // Skipped:
    product({ id: "FAKECANADA1", name: "Example Canada Card", countries: [{ abbr: "CA" }] }),
    product({ id: "FAKEPAYPAL1", name: "Example PayPal", category: "paypal", subcategory: undefined }),
    product({ id: "FAKEVENMO01", name: "Example Venmo", category: "venmo", subcategory: undefined }),
    product({ id: "FAKECHARIT1", name: "Example Charity", category: "charity", subcategory: undefined }),
    product({ id: "FAKENOAMT01", name: "Example No Amounts", skus: [] }),
    product({ id: "FAKEEURO001", name: "Example Euro Card", currency_codes: ["EUR"], skus: [{ min: 5, max: 50, currency_code: "EUR" }] }),
  ];
}
const ADDED = ["FAKEBOOKS01", "FAKECOFFEE1", "FAKENOLIST1", "FAKESETS001", "FAKEVISA001", "FAKEWORLD01"];

let fake: FakeTremendous;
let store: MemoryStore;
const env = { ...TREMENDOUS_ON } as Record<string, string | undefined>;
const sync = (s: MemoryStore = store, e: Record<string, string | undefined> = env) => syncTremendousCatalog(e, s, { fetchImpl: fake.fetch });
const card = (productId: string) => store.prizes.find((p) => p.id === catalogPrizeId(productId))!;
const snapshot = () => structuredClone(store.prizes);

/** Counts every write the sync can make. */
function spyWrites(s: MemoryStore) {
  return [
    vi.spyOn(s, "savePrize"),
    vi.spyOn(s, "updateCatalogGiftCard"),
    vi.spyOn(s, "setPrizeFlags"),
    vi.spyOn(s, "addPrizeImage"),
    vi.spyOn(s, "removePrizeImage"),
  ];
}
const writes = (spies: ReturnType<typeof spyWrites>) => spies.reduce((n, s) => n + s.mock.calls.length, 0);

/**
 * An empty store with no blocked groups: many of these cards are in food_and_drink, blocked by
 * default, and this suite covers the rest of the sync (blocked groups: test/blocked-groups.test.ts).
 */
function openStore(): MemoryStore {
  const s = new MemoryStore();
  s.settings.blockedGiftCardGroups = [];
  return s;
}

beforeEach(() => {
  clearCatalogCache();
  fake = new FakeTremendous();
  fake.products = catalog();
  store = openStore();
});
afterEach(() => vi.restoreAllMocks());

describe("adding the catalogue", () => {
  it("every US-dollar gift card for the US becomes a published gift card; any amount over a range, fixed for set values", async () => {
    const result = await sync();
    expect(result).toMatchObject({ ok: true, counts: { added: 6, updated: 0, hidden: 0, shownAgain: 0, unchanged: 0, failed: 0 } });
    expect(store.prizes.map((p) => (p.tremendousProductId ?? p.denominations[0]?.tremendousProductId)).sort()).toEqual(ADDED);
    for (const p of store.prizes) expect(p).toMatchObject({ type: "gift_card", category: "gift_cards", isPublished: true, isArchived: false, pointCost: null });

    expect(card("FAKECOFFEE1")).toMatchObject({
      name: "Example Coffee eGift",
      brand: "Example Coffee",
      description: "Example Coffee eGift (an example).",
      amountMode: "any",
      amountMinCents: 500,
      amountMaxCents: 10_000,
      tremendousProductId: "FAKECOFFEE1",
      giftCardGroup: "food_and_drink",
      denominations: [],
    });
    expect(card("FAKECOFFEE1").images).toEqual([expect.objectContaining({ url: "https://images.example.com/fake/fakecoffee1.png", storagePath: null, alt: "Example Coffee gift card" })]);
    // "<name> gift card" when the name doesn't already say so; the widest band of several.
    expect(card("FAKEBOOKS01")).toMatchObject({ name: "Example Books gift card", brand: "Example Books", amountMinCents: 1000, amountMaxCents: 5000, giftCardGroup: "entertainment" });
    expect(card("FAKEVISA001")).toMatchObject({ amountMinCents: 100, amountMaxCents: 200_000, giftCardGroup: "visa_card" });
    // No picture listed: no picture row.
    expect(card("FAKEWORLD01").giftCardGroup).toBe("food_and_drink");
  });

  it("rule a: no markup. Set values are fixed amounts at face value, ceil(value ÷ dollars_per_point) points (10 points = $1)", async () => {
    await sync();
    const shoes = card("FAKESETS001");
    expect(shoes).toMatchObject({ amountMode: "fixed", tremendousProductId: null, giftCardGroup: "fashion" });
    expect(shoes.denominations.map((d) => [d.valueCents, d.pointCost, d.isActive, d.tremendousProductId])).toEqual([
      [1000, 100, true, "FAKESETS001"],
      [1234, 124, true, "FAKESETS001"],
      [2500, 250, true, "FAKESETS001"],
      [5000, 500, true, "FAKESETS001"],
    ]);
  });

  it("rule a at another rate: 20 points = $1 → $10 is 200 points; no point value → no card is added", async () => {
    store.settings.dollarsPerPoint = 0.05;
    await sync();
    expect(card("FAKESETS001").denominations.map((d) => d.pointCost)).toEqual([200, 247, 500, 1000]);

    clearCatalogCache();
    store = openStore();
    store.settings.dollarsPerPoint = 0;
    const result = await sync();
    // Nothing can be priced (an any-amount card would show as 0 points): every card waits. Only
    // the one outside the US counts as "couldn't be offered".
    expect(result).toMatchObject({ ok: true, counts: { added: 0, skipped: 1 } });
    expect(store.prizes).toHaveLength(0);
    expect(result.ok && result.message).toContain(`7 cards wait for a point value. ${SYNC_NEEDS_RATE_NOTE}`);
    expect(result.ok && result.message).toContain("1 card Tremendous lists couldn't be offered");
  });

  it("rule e: skips non-USD, non-US, cash-out and charity products (and ones with no amounts)", async () => {
    const result = await sync();
    const ids = store.prizes.map((p) => p.tremendousProductId ?? p.denominations[0]?.tremendousProductId);
    for (const id of ["FAKEEURO001", "FAKECANADA1", "FAKEPAYPAL1", "FAKEVENMO01", "FAKECHARIT1", "FAKENOAMT01"]) expect(ids).not.toContain(id);
    // Cash-outs and charities aren't gift cards at all; the others are counted as skipped.
    expect(result).toMatchObject({ ok: true, counts: { skipped: 2 } });
    expect(result.ok && result.message).toContain("2 cards Tremendous lists couldn't be offered");
  });

  it("a card added by hand from the picker is matched, not added twice", async () => {
    const mine = await store.savePrize(null, {
      type: "gift_card",
      category: "gift_cards",
      name: "Example Coffee eGift",
      description: "Example Coffee eGift (an example).",
      brand: "Example Coffee",
      pointCost: null,
      stock: null,
      isPublished: true,
      denominations: [],
      variants: [],
      amountMode: "any",
      amountMinCents: 1000,
      amountMaxCents: 5000,
      tremendousProductId: "FAKECOFFEE1",
    }, { images: [{ storagePath: null, url: "https://images.example.com/fake/fakecoffee1.png", alt: "Example Coffee gift card" }] });
    const result = await sync();
    expect(result).toMatchObject({ ok: true, counts: { added: 5 } });
    expect(store.prizes.filter((p) => p.tremendousProductId === "FAKECOFFEE1").map((p) => p.id)).toEqual([mine.id]);
    // Its range ($10–$50, still sold) is the admin's and is kept.
    expect(store.prizes.find((p) => p.id === mine.id)).toMatchObject({ amountMinCents: 1000, amountMaxCents: 5000, giftCardGroup: "food_and_drink" });
  });
});

describe("rule d: idempotent", () => {
  it("a second run changes nothing and writes nothing", async () => {
    await sync();
    const before = snapshot();
    const spies = spyWrites(store);
    const again = await sync();
    expect(again).toMatchObject({ ok: true, counts: { added: 0, updated: 0, hidden: 0, shownAgain: 0, unchanged: 6, failed: 0 } });
    expect(writes(spies)).toBe(0);
    expect(store.prizes).toEqual(before);
    expect(again.ok && again.message).toBe("Gift cards synced: 0 added, 0 updated, 0 hidden, 6 unchanged. 2 cards Tremendous lists couldn't be offered (outside the US or no amounts).");
  });

  it("two syncs at the same moment add each card once (the id comes from the product)", async () => {
    const [a, b] = await Promise.all([sync(), sync()]);
    expect(store.prizes).toHaveLength(6);
    expect(new Set(store.prizes.map((p) => p.id)).size).toBe(6);
    expect((a.ok ? a.counts.added : 0) + (b.ok ? b.counts.added : 0)).toBe(6);
    expect(a.ok && b.ok && a.counts.failed + b.counts.failed).toBe(0);
  });

  it("the plan of a synced store is empty", async () => {
    await sync();
    const products = fake.products.map(toCatalogProduct).filter((p): p is CatalogProduct => p !== null);
    const plan = planCatalogSync(products, store.prizes, store.settings.dollarsPerPoint, store.settings.blockedGiftCardGroups);
    expect(plan).toMatchObject({ add: [], update: [], hide: [], unhide: [], unchanged: 6 });
  });
});

describe("updates", () => {
  it("a name, blurb, subcategory or picture change in Tremendous updates the card, and only those", async () => {
    await sync();
    const before = structuredClone(card("FAKECOFFEE1"));
    const coffee = fake.products.find((p) => p.id === "FAKECOFFEE1")!;
    coffee.name = "Example Coffee Co eGift";
    coffee.description = "<p>New <b>blurb</b>.</p>";
    coffee.subcategory = "restaurants";
    coffee.images = img("coffee-v2");
    clearCatalogCache();
    const result = await sync();
    expect(result).toMatchObject({ ok: true, counts: { added: 0, updated: 1, unchanged: 5 } });
    const after = card("FAKECOFFEE1");
    expect(after).toMatchObject({ name: "Example Coffee Co eGift", brand: "Example Coffee Co", description: "New blurb.", giftCardGroup: "restaurants" });
    expect(after.images).toEqual([{ ...before.images[0]!, url: "https://images.example.com/fake/coffee-v2.png", alt: "Example Coffee Co gift card" }]);
    // Same row, same place, same switch, same range.
    expect(after).toMatchObject({ id: before.id, sortOrder: before.sortOrder, isPublished: true, amountMinCents: 500, amountMaxCents: 10_000, createdAt: before.createdAt });
  });

  it("the admin's range is kept while Tremendous sells it, and reset to the widest band when it no longer does", async () => {
    await sync();
    const coffee = card("FAKECOFFEE1");
    coffee.amountMinCents = 1000;
    coffee.amountMaxCents = 2500;
    expect(await sync()).toMatchObject({ ok: true, counts: { updated: 0 } });
    expect(card("FAKECOFFEE1")).toMatchObject({ amountMinCents: 1000, amountMaxCents: 2500 });
    fake.products.find((p) => p.id === "FAKECOFFEE1")!.skus = [{ min: 15, max: 60, currency_code: "USD" }];
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { updated: 1 } });
    expect(card("FAKECOFFEE1")).toMatchObject({ amountMinCents: 1500, amountMaxCents: 6000 });
  });

  it("fixed amounts and their points are never changed on a card we have", async () => {
    await sync();
    const shoes = card("FAKESETS001");
    shoes.denominations[0]!.pointCost = 90;
    fake.products.find((p) => p.id === "FAKESETS001")!.skus.push({ min: 100, max: 100, currency_code: "USD" });
    clearCatalogCache();
    await sync();
    expect(card("FAKESETS001").denominations.map((d) => [d.valueCents, d.pointCost])).toEqual([
      [1000, 90],
      [1234, 124],
      [2500, 250],
      [5000, 500],
    ]);
  });

  it("an uploaded photo (the admin's) is never replaced", async () => {
    await sync();
    const coffee = card("FAKECOFFEE1");
    coffee.images = [{ ...coffee.images[0]!, storagePath: "coffee/photo.png", url: null }];
    fake.products.find((p) => p.id === "FAKECOFFEE1")!.images = img("coffee-v2");
    clearCatalogCache();
    await sync();
    expect(card("FAKECOFFEE1").images).toEqual([expect.objectContaining({ storagePath: "coffee/photo.png", url: null })]);
  });
});

describe("rule b: gone from Tremendous", () => {
  it("is hidden (never deleted), members don't see it, and it comes back when the product returns", async () => {
    await sync();
    const books = fake.products.find((p) => p.id === "FAKEBOOKS01")!;
    fake.products = fake.products.filter((p) => p !== books);
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { hidden: 1, unchanged: 5 } });
    expect(store.prizes).toHaveLength(6);
    expect(card("FAKEBOOKS01")).toMatchObject({ stockHidden: true, isPublished: true, isArchived: false });
    expect((await store.listPrizes()).map((p) => p.id)).not.toContain(catalogPrizeId("FAKEBOOKS01"));
    // Still gone: nothing more to do.
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { hidden: 0, updated: 0, unchanged: 6 } });

    fake.products.push(books);
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { shownAgain: 1, hidden: 0, added: 0 } });
    expect(card("FAKEBOOKS01").stockHidden).toBe(false);
    expect((await store.listPrizes()).map((p) => p.id)).toContain(catalogPrizeId("FAKEBOOKS01"));
  });

  it("a product still listed but no longer offered for new cards (e.g. now outside the US) isn't hidden", async () => {
    await sync();
    fake.products.find((p) => p.id === "FAKEWORLD01")!.countries = [{ abbr: "CA" }];
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { hidden: 0 } });
    expect(card("FAKEWORLD01").stockHidden).toBeFalsy();
  });

  it("hand-made gift cards without a product, and premium gifts, are never hidden", async () => {
    const manual = await store.savePrize(null, { type: "gift_card", category: "gift_cards", name: "Bought by hand", description: "", brand: "Corner Shop", pointCost: null, stock: null, isPublished: true, denominations: [{ valueCents: 2500, pointCost: 250, isActive: true }], variants: [] });
    const premium = await store.savePrize(null, { type: "premium_gift", category: "premium_gifts", name: "Tumbler", description: "", brand: null, pointCost: 375, stock: null, isPublished: true, denominations: [], variants: [] });
    await sync();
    expect(store.prizes.find((p) => p.id === manual.id)!.stockHidden).toBeFalsy();
    expect(store.prizes.find((p) => p.id === premium.id)!.stockHidden).toBeFalsy();
  });
});

describe("rule c: the admin's switches", () => {
  it("an unpublished card stays unpublished: through updates, hiding and coming back", async () => {
    await sync();
    await store.setPrizeFlags(catalogPrizeId("FAKECOFFEE1"), { isPublished: false });
    const coffee = fake.products.find((p) => p.id === "FAKECOFFEE1")!;
    coffee.name = "Renamed Coffee eGift";
    clearCatalogCache();
    await sync();
    expect(card("FAKECOFFEE1")).toMatchObject({ isPublished: false, name: "Renamed Coffee eGift" });
    fake.products = fake.products.filter((p) => p !== coffee);
    clearCatalogCache();
    await sync();
    fake.products.push(coffee);
    clearCatalogCache();
    await sync();
    expect(card("FAKECOFFEE1")).toMatchObject({ isPublished: false, stockHidden: false });
  });

  it("an archived card is never touched (renamed, gone or back) and its product is never added again", async () => {
    await sync();
    await store.setPrizeFlags(catalogPrizeId("FAKECOFFEE1"), { isArchived: true });
    const before = structuredClone(card("FAKECOFFEE1"));
    const coffee = fake.products.find((p) => p.id === "FAKECOFFEE1")!;
    coffee.name = "Renamed Coffee eGift";
    coffee.skus = [{ min: 20, max: 30, currency_code: "USD" }];
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { added: 0, updated: 0 } });
    expect(card("FAKECOFFEE1")).toEqual(before);
    fake.products = fake.products.filter((p) => p !== coffee);
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { hidden: 0 } });
    expect(card("FAKECOFFEE1")).toEqual(before);
    expect(store.prizes.filter((p) => p.tremendousProductId === "FAKECOFFEE1")).toHaveLength(1);
  });

  it("an archived card added by hand (any id) also keeps its product from coming back", async () => {
    const archived = await store.savePrize(null, { type: "gift_card", category: "gift_cards", name: "Old shoes card", description: "", brand: null, pointCost: null, stock: null, isPublished: true, denominations: [{ valueCents: 1000, pointCost: 100, isActive: true, tremendousProductId: "FAKESETS001" }], variants: [] });
    await store.setPrizeFlags(archived.id, { isArchived: true });
    await sync();
    expect(store.prizes.some((p) => p.id === catalogPrizeId("FAKESETS001"))).toBe(false);
  });
});

describe("rule e: no writes when Tremendous can't answer", () => {
  it("off: no HTTP call at all, nothing written, and it says why", async () => {
    const spies = spyWrites(store);
    const result = await sync(store, { ...env, KUDOS_TREMENDOUS_ENABLED: "" });
    expect(result).toEqual({ ok: false, state: "off", message: SYNC_OFF_MESSAGE });
    expect(fake.calls).toHaveLength(0);
    expect(writes(spies)).toBe(0);
  });

  it("on but not set up: no HTTP call, nothing written, the missing setting named (never a value)", async () => {
    const spies = spyWrites(store);
    const result = await sync(store, { KUDOS_TREMENDOUS_ENABLED: "1" });
    expect(result).toMatchObject({ ok: false, state: "unconfigured" });
    expect(!result.ok && result.message).toMatch(/^Nothing was changed\. .*KUDOS_TREMENDOUS_API_KEY is empty/);
    expect(fake.calls).toHaveLength(0);
    expect(writes(spies)).toBe(0);
  });

  it.each([
    [401, /Nothing was changed\. Tremendous didn't accept the API key \(401\)/],
    [429, /Nothing was changed\. Tremendous is limiting how fast we can call it \(429\)\. Wait a minute, then try again\./],
    [500, /Nothing was changed\. Tremendous had a server problem \(500\)/],
    [503, /Nothing was changed\. Tremendous had a server problem \(503\)/],
  ])("a %i: nothing written, a clear message (no key)", async (status, message) => {
    await sync();
    const before = snapshot();
    fake.failNext(/GET \/products/, status);
    clearCatalogCache();
    const spies = spyWrites(store);
    const result = await sync();
    expect(result).toMatchObject({ ok: false, state: "error" });
    expect(!result.ok && result.message).toMatch(message);
    expect(!result.ok && result.message).not.toContain(FAKE_KEY);
    expect(writes(spies)).toBe(0);
    expect(store.prizes).toEqual(before);
  });

  it("a failed refresh that falls back to the cached catalogue writes nothing either", async () => {
    await loadCatalog(env, { fetchImpl: fake.fetch });
    fake.products = fake.products.filter((p) => p.id !== "FAKEBOOKS01");
    fake.failNext(/GET \/products/, 503);
    const spies = spyWrites(store);
    expect(await sync()).toMatchObject({ ok: false, state: "error" });
    expect(writes(spies)).toBe(0);
  });

  it("timeouts and unreadable answers: nothing written", async () => {
    for (const failure of ["timeout", "network", "garbage"] as const) {
      clearCatalogCache();
      fake.failNext(/GET \/products/, failure);
      const spies = spyWrites(store);
      expect(await sync(), failure).toMatchObject({ ok: false, state: "error" });
      expect(writes(spies)).toBe(0);
      vi.restoreAllMocks();
    }
  });

  it("an answer with no gift cards at all hides nothing (it's treated as a problem)", async () => {
    await sync();
    fake.products = fake.products.filter((p) => p.category === "paypal");
    clearCatalogCache();
    const spies = spyWrites(store);
    expect(await sync()).toEqual({ ok: false, state: "empty", message: SYNC_EMPTY_MESSAGE });
    expect(writes(spies)).toBe(0);
    expect(store.prizes.every((p) => !p.stockHidden)).toBe(true);
  });

  it("only ever calls GET /products on the sandbox, with the key in the header only", async () => {
    await sync();
    expect(fake.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /products"]);
    expect(fake.calls[0]!.url).toMatch(/^https:\/\/testflight\.tremendous\.com\/api\/v2\/products\?currency=USD$/);
    expect(fake.calls[0]!.authorization).toBe(`Bearer ${FAKE_KEY}`);
  });
});

describe("a save that fails", () => {
  it("is counted and reported; the rest still sync, and the next run picks it up", async () => {
    const real = store.savePrize.bind(store);
    vi.spyOn(store, "savePrize").mockImplementation(async (id, input, options) => {
      if (options?.newId === catalogPrizeId("FAKEBOOKS01")) throw new Error("connection reset");
      return real(id, input, options);
    });
    const result = await sync();
    expect(result).toMatchObject({ ok: true, counts: { added: 5, failed: 1 } });
    expect(result.ok && result.errors).toEqual(["add FAKEBOOKS01: connection reset"]);
    expect(result.ok && result.message).toContain("1 change couldn't be saved; run the sync again.");
    vi.restoreAllMocks();
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { added: 1, failed: 0 } });
  });
});

describe("review round 1", () => {
  const handMade = (extra: Partial<Parameters<MemoryStore["savePrize"]>[1]> = {}) =>
    store.savePrize(
      null,
      {
        type: "gift_card",
        category: "gift_cards",
        name: "Our coffee card",
        description: "Our own words.",
        brand: "Corner Coffee",
        pointCost: null,
        stock: null,
        isPublished: true,
        denominations: [],
        variants: [],
        amountMode: "any",
        amountMinCents: 1000,
        amountMaxCents: 5000,
        tremendousProductId: "FAKECOFFEE1",
        ...extra,
      },
      { images: [{ storagePath: null, url: "https://images.example.com/ours.png", alt: "Ours" }] },
    );

  it("a card an admin added by hand keeps its name, brand, blurb and picture; it gets its subcategory", async () => {
    const mine = await handMade();
    await sync();
    const after = store.prizes.find((p) => p.id === mine.id)!;
    expect(after).toMatchObject({ name: "Our coffee card", brand: "Corner Coffee", description: "Our own words.", giftCardGroup: "food_and_drink" });
    expect(after.images).toEqual([expect.objectContaining({ url: "https://images.example.com/ours.png", alt: "Ours" })]);
    // A copy of a synced card is the admin's too: renamed, it stays renamed.
    const copy = await store.savePrize(null, { ...structuredClone(card("FAKEBOOKS01")), name: "Books (copy)", denominations: [], variants: [] });
    clearCatalogCache();
    await sync();
    expect(store.prizes.find((p) => p.id === copy.id)!.name).toBe("Books (copy)");
    // Without a picture it gets the catalogue's.
    store.prizes.find((p) => p.id === mine.id)!.images = [];
    clearCatalogCache();
    await sync();
    expect(store.prizes.find((p) => p.id === mine.id)!.images).toEqual([expect.objectContaining({ url: "https://images.example.com/fake/fakecoffee1.png" })]);
  });

  it("an any-amount card keeps no claim on the product its old fixed amounts used (that card is still added)", async () => {
    // Switched from fixed amounts of FAKESETS001 to any amount of FAKECOFFEE1: the old amounts stay (hidden).
    await handMade({ denominations: [{ valueCents: 1000, pointCost: 100, isActive: true, tremendousProductId: "FAKESETS001" }] });
    await sync();
    expect(card("FAKESETS001")).toBeDefined();
    expect(store.prizes.filter((p) => p.tremendousProductId === "FAKECOFFEE1")).toHaveLength(1);
  });

  it("an any-amount card Tremendous now sells only in set amounts is hidden, and back when a range returns", async () => {
    await sync();
    const coffee = fake.products.find((p) => p.id === "FAKECOFFEE1")!;
    coffee.skus = [{ min: 25, max: 25, currency_code: "USD" }];
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { hidden: 1, updated: 0 } });
    expect(card("FAKECOFFEE1")).toMatchObject({ stockHidden: true, amountMinCents: 500, amountMaxCents: 10_000 });
    coffee.skus = [{ min: 5, max: 100, currency_code: "USD" }];
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { shownAgain: 1 } });
    expect(card("FAKECOFFEE1").stockHidden).toBe(false);
  });

  it("refuses to hide most of the cards at once (another account or base URL): nothing written, says why", async () => {
    await sync();
    fake.products = [product({ id: "FAKEOTHER01", name: "Example Other Account Card" })];
    clearCatalogCache();
    const spies = spyWrites(store);
    const result = await sync();
    expect(result).toEqual({ ok: false, state: "error", message: massHideMessage(6, 6) });
    expect(!result.ok && result.message).toMatch(/^Nothing was changed: Tremendous no longer lists 6 of your 6 gift cards/);
    expect(writes(spies)).toBe(0);
    vi.restoreAllMocks();
    // A few gone at once is normal.
    fake.products = catalog().filter((p) => p.id !== "FAKEBOOKS01");
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { hidden: 1 } });
  });

  it("leaves out set amounts whose points would pass the database's cap (1,000,000)", async () => {
    fake.products.push(product({ id: "FAKEBIG0001", name: "Example Big Card", skus: [{ min: 50, max: 50, currency_code: "USD" }, { min: 200_000, max: 200_000, currency_code: "USD" }] }));
    fake.products.push(product({ id: "FAKEHUGE001", name: "Example Huge Card", skus: [{ min: 150_000, max: 150_000, currency_code: "USD" }] }));
    const result = await sync();
    expect(card("FAKEBIG0001").denominations.map((d) => [d.valueCents, d.pointCost])).toEqual([[5000, 500]]);
    expect(store.prizes.some((p) => p.id === catalogPrizeId("FAKEHUGE001"))).toBe(false);
    expect(result).toMatchObject({ ok: true, counts: { skipped: 3 } });
  });

  it("a picture URL with spaces or over 1,000 characters isn't used (prize_images.url would refuse it)", () => {
    const base = { id: "FAKEPIC0001", name: "Pic", category: "merchant_card", currency_codes: ["USD"], skus: [{ min: 5, max: 50, currency_code: "USD" }] };
    const pic = (src: string) => toCatalogProduct({ ...base, images: [{ src, type: "card" }] })!.cardUrl;
    expect(pic(" https://images.example.com/a.png ")).toBe("https://images.example.com/a.png");
    expect(pic("https://images.example.com/a b.png")).toBe("https://images.example.com/a%20b.png");
    expect(pic(`https://images.example.com/${"x".repeat(1000)}.png`)).toBeNull();
    expect(pic("http://images.example.com/a.png")).toBeNull();
  });

  it("a long name cut at 120 characters is trimmed, so the next run sees no change", async () => {
    fake.products.push(product({ id: "FAKELONG001", name: `${"Example ".repeat(15)}Card` }));
    await sync();
    expect(card("FAKELONG001").name.length).toBeLessThanOrEqual(120);
    expect(card("FAKELONG001").name).toBe(card("FAKELONG001").name.trim());
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { updated: 0, added: 0 } });
  });
});

describe("review round 2", () => {
  it("a card coming back with a new range is shown in the same step as the range, never before it", async () => {
    await sync();
    const coffee = fake.products.find((p) => p.id === "FAKECOFFEE1")!;
    fake.products = fake.products.filter((p) => p !== coffee);
    clearCatalogCache();
    await sync();
    expect(card("FAKECOFFEE1").stockHidden).toBe(true);
    coffee.skus = [{ min: 20, max: 60, currency_code: "USD" }];
    fake.products.push(coffee);
    // The update fails: it stays hidden (its old $5–$100 range isn't sold any more).
    const real = store.updateCatalogGiftCard.bind(store);
    const spy = vi.spyOn(store, "updateCatalogGiftCard").mockRejectedValueOnce(new Error("connection reset"));
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { shownAgain: 0, failed: 1 } });
    expect(card("FAKECOFFEE1")).toMatchObject({ stockHidden: true, amountMinCents: 500, amountMaxCents: 10_000 });
    // Out of time before it: still hidden.
    clearCatalogCache();
    let clock = 0;
    const late = await syncTremendousCatalog(env, store, { fetchImpl: fake.fetch, budgetMs: 0, now: () => clock++ });
    expect(late).toMatchObject({ ok: true, counts: { left: 1 } });
    expect(card("FAKECOFFEE1").stockHidden).toBe(true);
    // Then it works: one update with the range and the show.
    spy.mockImplementation(real);
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { shownAgain: 1, updated: 1 } });
    expect(card("FAKECOFFEE1")).toMatchObject({ stockHidden: false, amountMinCents: 2000, amountMaxCents: 6000 });
    expect(spy.mock.calls.at(-1)![1]).toMatchObject({ showAgain: true, amountMinCents: 2000, amountMaxCents: 6000 });
  });

  it("the mass-hide guard: products going one at a time never add up to a refusal; a switch of account does; range hides don't count", async () => {
    await sync();
    // Five products go, one per run: each run hides one, nothing is refused.
    const gone: string[] = [];
    for (const id of ["FAKEBOOKS01", "FAKECOFFEE1", "FAKEWORLD01", "FAKENOLIST1", "FAKEVISA001"]) {
      gone.push(id);
      fake.products = catalog().filter((p) => !gone.includes(p.id));
      clearCatalogCache();
      expect(await sync(), id).toMatchObject({ ok: true, counts: { hidden: 1 } });
    }
    // And the next normal run (a new card) still works.
    fake.products.push(product({ id: "FAKENEW0001", name: "Example New Card" }));
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { added: 1 } });

    // A catalogue with other product ids: every visible card would go at once.
    clearCatalogCache();
    store = openStore();
    fake.products = catalog();
    await sync();
    fake.products = [product({ id: "FAKEOTHER01", name: "Example Other Account Card" })];
    clearCatalogCache();
    const spies = spyWrites(store);
    expect(await sync()).toEqual({ ok: false, state: "error", message: massHideMessage(6, 6) });
    expect(writes(spies)).toBe(0);
    vi.restoreAllMocks();

    // Every range card now sold only in set amounts: hidden (they're still listed), no refusal.
    fake.products = catalog().map((p) => (p.skus.some((k) => k.max > k.min) ? { ...p, skus: [{ min: 25, max: 25, currency_code: "USD" }] } : p));
    clearCatalogCache();
    const result = await sync();
    expect(result).toMatchObject({ ok: true, counts: { hidden: 5 } });
    expect(store.prizes.filter((p) => p.amountMode === "any").every((p) => p.stockHidden)).toBe(true);
  });

  it("an update planned for one product doesn't land on a card an admin moved to another meanwhile", async () => {
    await sync();
    const coffee = fake.products.find((p) => p.id === "FAKECOFFEE1")!;
    coffee.skus = [{ min: 20, max: 60, currency_code: "USD" }];
    clearCatalogCache();
    const real = store.updateCatalogGiftCard.bind(store);
    vi.spyOn(store, "updateCatalogGiftCard").mockImplementation(async (id, patch) => {
      // The admin switches the card to the prepaid product just before the update runs.
      const c = store.prizes.find((p) => p.id === id)!;
      if (c.tremendousProductId === "FAKECOFFEE1") c.tremendousProductId = "FAKEVISA001";
      return real(id, patch);
    });
    const result = await sync();
    expect(result).toMatchObject({ ok: true, counts: { updated: 0 } });
    expect(card("FAKECOFFEE1")).toMatchObject({ tremendousProductId: "FAKEVISA001", amountMinCents: 500, amountMaxCents: 10_000 });
  });

  it("a hide planned for a gone product doesn't land on a card an admin moved to a listed one meanwhile", async () => {
    await sync();
    fake.products = catalog().filter((p) => p.id !== "FAKECOFFEE1");
    clearCatalogCache();
    const real = store.updateCatalogGiftCard.bind(store);
    vi.spyOn(store, "updateCatalogGiftCard").mockImplementation(async (id, patch) => {
      const c = store.prizes.find((p) => p.id === id)!;
      if (c.tremendousProductId === "FAKECOFFEE1") c.tremendousProductId = "FAKEVISA001";
      return real(id, patch);
    });
    expect(await sync()).toMatchObject({ ok: true, counts: { hidden: 0 } });
    expect(card("FAKECOFFEE1").tremendousProductId).toBe("FAKEVISA001");
    expect(card("FAKECOFFEE1").stockHidden).toBeFalsy();
  });

  it("a card adds at most as many set amounts as the prize editor has rows (the smallest)", async () => {
    fake.products.push(product({ id: "FAKEMANYAMT", name: "Example Many Amounts Card", skus: [5, 10, 15, 20, 25, 50, 75, 100].map((v) => ({ min: v, max: v, currency_code: "USD" })) }));
    await sync();
    expect(card("FAKEMANYAMT").denominations.map((d) => d.valueCents)).toEqual([500, 1000, 1500, 2000, 2500, 5000]);
    expect(DENOMINATION_ROWS).toBe(6);
  });

  it("set values still count when the ranges it lists can't be used", async () => {
    fake.products.push(product({ id: "FAKEODD0001", name: "Example Odd Card", skus: [{ min: 10, max: 10.004, currency_code: "USD" }, { min: 25, max: 25, currency_code: "USD" }] }));
    await sync();
    expect(card("FAKEODD0001")).toMatchObject({ amountMode: "fixed" });
    expect(card("FAKEODD0001").denominations.map((d) => d.valueCents)).toEqual([2500]);
  });
});

describe("big catalogues", () => {
  it("new cards go to the end of the list, A to Z, each with its own place (safe to save at the same time)", async () => {
    const mine = await store.savePrize(null, { type: "custom", category: "experiences", name: "Team lunch", description: "", brand: null, pointCost: 100, stock: null, isPublished: true, denominations: [], variants: [] });
    await sync();
    const added = store.prizes.filter((p) => p.id !== mine.id).sort((a, b) => a.sortOrder - b.sortOrder);
    expect(added.map((p) => p.sortOrder)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(added.map((p) => p.brand)).toEqual(["Example Anywhere", "Example Books", "Example Coffee", "Example Prepaid", "Example Shoes", "Example World"]);
    expect(store.prizes.find((p) => p.id === mine.id)!.sortOrder).toBe(0);
  });

  it("stops starting saves at its time budget and says so; the next run finishes", async () => {
    let clock = 0;
    const result = await syncTremendousCatalog(env, store, { fetchImpl: fake.fetch, concurrency: 1, budgetMs: 2, now: () => clock++ });
    expect(result.ok && result.counts.added + result.counts.left).toBe(6);
    expect(result.ok && result.counts.left).toBeGreaterThan(0);
    expect(result.ok && result.message).toMatch(/still to do: run the sync again to finish/);
    clearCatalogCache();
    expect(await sync()).toMatchObject({ ok: true, counts: { left: 0 } });
    expect(store.prizes).toHaveLength(6);
  });
});

describe("helpers", () => {
  it("catalogPrizeId is a stable UUID per product", () => {
    expect(catalogPrizeId("FAKECOFFEE1")).toBe(catalogPrizeId("FAKECOFFEE1"));
    expect(catalogPrizeId("FAKECOFFEE1")).not.toBe(catalogPrizeId("FAKEBOOKS01"));
    expect(catalogPrizeId("FAKECOFFEE1")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("storedGroup fits the column's check", () => {
    expect(storedGroup("food_and_drink")).toBe("food_and_drink");
    expect(storedGroup("Home & Garden")).toBe("home_garden");
    expect(storedGroup("???")).toBe("other");
    expect(storedGroup("x".repeat(80))).toHaveLength(60);
  });

  it("syncMessage lists the counts", () => {
    expect(syncMessage({ added: 1, updated: 2, hidden: 3, shownAgain: 0, unchanged: 1200, skipped: 0, failed: 0, left: 0 })).toBe("Gift cards synced: 1 added, 2 updated, 3 hidden, 1,200 unchanged.");
    expect(syncMessage({ added: 0, updated: 0, hidden: 0, shownAgain: 2, unchanged: 0, skipped: 1, failed: 0, left: 0 })).toBe(
      "Gift cards synced: 0 added, 0 updated, 0 hidden, 2 shown again, 0 unchanged. 1 card Tremendous lists couldn't be offered (outside the US or no amounts).",
    );
  });
});
