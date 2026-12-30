/**
 * The Rewards store's brand (?brand=) and product type (?product_type=) filters: the pure rules and
 * links, then the member's pages (chips, the brand menu, pills, Clear all, the result count, the
 * toolbar keeping the choices, the card's badge and eyebrow). MemoryStore with fake data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { brandOptions, filterPrizes, knownBrand, NO_FILTERS, parseShopFilters, productTypeOptions, shopHref, type ShopFilters } from "@/lib/points/catalogue";
import { isProductType, parseProductTypeChoice, PRODUCT_TYPE_LABELS, PRODUCT_TYPES, productTypeOf } from "@/lib/points/product-types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { activeFilters, CLEAR_FILTERS, legacyShopHref, rewardCount, storeHref } from "@/lib/shop/storefront";
import { MAX_BRAND_CHIPS } from "@/components/shop/StoreFilters";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getPointsWriter: async () => ctx.store, getAdminDeps: async () => ({ store: ctx.store }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const NOW = new Date("2026-12-28T10:00:00Z");
/** A few of each type; JBL, YETI and Logitech have more than one. */
const SHOWN = [
  "jbl-charge-6", "jbl-flip-7", "yeti-rambler-20-oz-tumbler", "yeti-daytrip-5l-lunch-box", "logitech-mx-master-4", "logitech-mx-keys-s",
  "hydro-flask-32-oz-wide-mouth", "carhartt-knit-cuffed-beanie-a18",
];
const shelf = premiumShelfRows({ now: NOW, published: SHOWN }).prizes;
const gift = (key: string) => shelf.find((p) => p.id === `premium-${key}`)!;
const names = (list: readonly Prize[]) => list.map((p) => p.name).sort();
const f = (over: Partial<ShopFilters>): ShopFilters => ({ ...NO_FILTERS, ...over });

describe("reading ?brand= and ?product_type=", () => {
  it("trims and collapses spaces; an empty brand or a type that isn't on the list is ignored", () => {
    expect(parseShopFilters({ brand: "  Hydro   Flask " }).brand).toBe("Hydro Flask");
    expect(parseShopFilters({ brand: ["JBL", "Bose"] }).brand).toBe("JBL");
    for (const brand of ["", "   ", undefined]) expect(parseShopFilters({ brand }).brand).toBeNull();
    expect(parseShopFilters({ brand: "x".repeat(500) }).brand).toHaveLength(120);
    for (const t of [...PRODUCT_TYPES, "gift_cards"]) expect(parseShopFilters({ product_type: t }).productType).toBe(t);
    expect(parseShopFilters({ product_type: ["wellness", "apparel"] }).productType).toBe("wellness");
    for (const product_type of ["", "weapons", "Drinkware", "food_and_drink", undefined]) expect(parseShopFilters({ product_type }).productType).toBeNull();
  });

  it("a brand is matched against the page's own rewards, any case and spacing, and one it doesn't have is null", () => {
    expect(knownBrand(shelf, "hydro  flask")).toBe("Hydro Flask");
    expect(knownBrand(shelf, "jbl")).toBe("JBL");
    // Not on the page: made up, empty, or only on a draft.
    for (const brand of ["Nobody", "", null, undefined, "Sonos"]) expect(knownBrand(shelf, brand)).toBeNull();
  });
});

describe("filtering", () => {
  it("by brand, ignoring case and extra spaces (the same rule as Group by brand)", () => {
    expect(names(filterPrizes(shelf, f({ brand: "JBL" })))).toEqual(["JBL Charge 6", "JBL Flip 7"]);
    const messy = [...shelf, { ...gift("jbl-charge-6"), id: "messy", name: "JBL Go", brand: "  jbl " }];
    expect(names(filterPrizes(messy, f({ brand: " Jbl  " })))).toEqual(["JBL Charge 6", "JBL Flip 7", "JBL Go"]);
    expect(filterPrizes(shelf, f({ brand: "Nobody" }))).toEqual([]);
  });

  it("by product type; rewards that aren't things we ship never have one, and sized clothing without one is Apparel", () => {
    expect(names(filterPrizes(shelf, f({ productType: "drinkware" })))).toEqual(["Hydro Flask 32 oz Wide Mouth with Straw Cap", "YETI Rambler 20 oz Tumbler"]);
    const card = { ...gift("jbl-charge-6"), id: "card", type: "gift_card", category: "gift_cards" } as Prize;
    expect(productTypeOf(card)).toBeNull();
    const shirt = { ...gift("jbl-charge-6"), id: "shirt", name: "Team T-shirt", type: "apparel", category: "apparel", brand: null, productType: null } as Prize;
    expect(productTypeOf(shirt)).toBe("apparel");
    expect(productTypeOf({ ...shirt, productType: "drinkware" })).toBe("drinkware");
    expect(productTypeOf({ ...gift("jbl-charge-6"), productType: null })).toBeNull();
    expect(names(filterPrizes([...shelf, card], f({ productType: "apparel" })))).toEqual(["Carhartt Knit Cuffed Beanie"]);
  });

  it("together with each other, the search, the points range, the stock filter, the category and the sort", () => {
    expect(names(filterPrizes(shelf, f({ brand: "YETI", productType: "drinkware" })))).toEqual(["YETI Rambler 20 oz Tumbler"]);
    expect(filterPrizes(shelf, f({ brand: "YETI", productType: "wellness" }))).toEqual([]);
    expect(names(filterPrizes(shelf, f({ brand: "JBL", query: "flip" })))).toEqual(["JBL Flip 7"]);
    expect(names(filterPrizes(shelf, f({ brand: "JBL", minPoints: 1650 })))).toEqual(["JBL Charge 6"]);
    expect(filterPrizes(shelf, f({ productType: "desk_office", maxPoints: 1300 })).map((p) => p.name)).toEqual(["Logitech MX Master 4 Wireless Mouse"]);
    expect(filterPrizes(shelf, f({ brand: "Logitech", inStockOnly: true, category: "premium_gifts", sort: "points_desc" })).map((p) => p.name)).toEqual([
      "Logitech MX Keys S Keyboard",
      "Logitech MX Master 4 Wireless Mouse",
    ]);
    expect(filterPrizes(shelf, f({ brand: "Logitech", category: "gift_cards" }))).toEqual([]);
  });

  it("choices with counts: only what the shop shows, brands A to Z, types in the store's order and none with zero", () => {
    expect(brandOptions(shelf).map((o) => `${o.label} ${o.count}`)).toEqual(["Carhartt 1", "Hydro Flask 1", "JBL 2", "Logitech 2", "YETI 2"]);
    expect(productTypeOptions(shelf).map((o) => `${o.label} ${o.count}`)).toEqual(["Tech & Audio 2", "Drinkware 2", "Desk & Office 2", "Travel & Carry 1", "Apparel 1"]);
    const two = [{ ...gift("jbl-charge-6"), brand: "Hydro  Flask" }, { ...gift("jbl-flip-7"), brand: "HYDRO FLASK" }];
    expect(brandOptions(two)).toEqual([{ value: "Hydro Flask", label: "Hydro Flask", count: 2 }]);
    // Spelled as the page has it, even when the filters leave only the other spelling; the chosen one stays at 0.
    expect(brandOptions(two, [two[1]!], "Hydro Flask")).toEqual([{ value: "Hydro Flask", label: "Hydro Flask", count: 1 }]);
    expect(brandOptions(shelf, [gift("yeti-rambler-20-oz-tumbler")], "JBL").map((o) => `${o.label} ${o.count}`)).toEqual(["JBL 0", "YETI 1"]);
    // Every gift card is one more choice, wherever categories mix.
    const card = { ...gift("jbl-charge-6"), id: "card", type: "gift_card", category: "gift_cards" } as Prize;
    expect(names(filterPrizes([...shelf, card], f({ productType: "gift_cards" })))).toEqual(["JBL Charge 6"]);
    expect(productTypeOptions([gift("jbl-charge-6"), card]).map((o) => `${o.value} ${o.count}`)).toEqual(["gift_cards 1", "tech_audio 1"]);
    expect(productTypeOptions([gift("jbl-charge-6")], "wellness").map((o) => `${o.label} ${o.count}`)).toEqual(["Tech & Audio 1", "Wellness 0"]);
  });
});

describe("links and pills", () => {
  const all = f({ query: "steel", brand: "Hydro Flask", productType: "drinkware", minPoints: 100, maxPoints: 1500, inStockOnly: true, sort: "points_asc", byBrand: true });

  it("every link keeps the brand and product type; the type only where there are things we ship", () => {
    expect(storeHref(all)).toBe("/rewards/all?q=steel&brand=Hydro+Flask&product_type=drinkware&min=100&max=1500&stock=1&sort=points_asc&view=brand");
    expect(storeHref({ ...all, category: "premium_gifts" })).toBe("/rewards/premium-gifts?q=steel&brand=Hydro+Flask&product_type=drinkware&min=100&max=1500&stock=1&sort=points_asc&view=brand");
    expect(storeHref({ ...all, category: "gift_cards", group: "fashion" })).toBe("/rewards/gift-cards?q=steel&group=fashion&brand=Hydro+Flask&min=100&max=1500&stock=1&sort=points_asc&view=brand");
    expect(storeHref({ ...all, productType: "gift_cards", category: "premium_gifts" })).not.toContain("product_type");
    expect(shopHref("/rewards", all, { brand: null, productType: null })).toBe("/rewards?q=steel&min=100&max=1500&stock=1&sort=points_asc&view=brand");
    // A link reads back as the same filters ("&" and all).
    const odd = f({ brand: "Barnes & Noble", productType: "travel_carry" });
    expect(parseShopFilters(Object.fromEntries(new URLSearchParams(storeHref(odd).split("?")[1])))).toEqual(odd);
  });

  it("an old Rewards link with a category and a product type goes to its page with them", () => {
    expect(legacyShopHref({ category: "premium_gifts", product_type: "wellness" })).toBe("/rewards/premium-gifts?product_type=wellness");
  });

  it("a pill per filter that's on, each taking off only itself; Clear all keeps the subcategory, sort and grouping", () => {
    expect(activeFilters(all).map((p) => p.label)).toEqual(["Drinkware", "Hydro Flask", "“steel”", "100 to 1,500 points", "In stock"]);
    for (const pill of activeFilters(all)) expect(activeFilters({ ...all, ...pill.without }).map((p) => p.key), pill.key).toEqual(activeFilters(all).map((p) => p.key).filter((k) => k !== pill.key));
    expect(activeFilters(f({ minPoints: 1500 }))[0]!.label).toBe("1,500 points or more");
    expect(activeFilters(f({ maxPoints: 0 }))[0]!.label).toBe("Up to 0 points");
    expect(activeFilters(f({ sort: "name", byBrand: true, group: "fashion" }))).toEqual([]);
    expect(storeHref({ ...all, category: "gift_cards", group: "fashion" }, CLEAR_FILTERS)).toBe("/rewards/gift-cards?group=fashion&sort=points_asc&view=brand");
    expect([0, 1, 12, 1234].map(rewardCount)).toEqual(["0 rewards", "1 reward", "12 rewards", "1,234 rewards"]);
  });
});

describe("the fixed list", () => {
  it("eight types with labels; the admin's choice is one of them or none", () => {
    expect(PRODUCT_TYPES.map((t) => PRODUCT_TYPE_LABELS[t])).toEqual(["Tech & Audio", "Drinkware", "Desk & Office", "Home & Kitchen", "Coffee & Food", "Travel & Carry", "Wellness", "Apparel"]);
    expect(isProductType("other")).toBe(false);
    expect(parseProductTypeChoice(" drinkware ")).toEqual({ ok: true, productType: "drinkware" });
    expect(parseProductTypeChoice("")).toEqual({ ok: true, productType: null });
    expect(parseProductTypeChoice("Drinkware")).toMatchObject({ ok: false });
  });
});

describe("the store's pages (member GET)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
    const rows = premiumShelfRows({ now: NOW, published: SHOWN });
    ctx.store.prizes.push(...rows.prizes);
    for (const s of rows.sourcing) ctx.store.sourcing.set(s.prizeId, s);
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const facet = (html: string, what: string) => /[\s\S]*?<\/nav>/.exec(html.slice(html.indexOf(`aria-label="Filter by ${what}"`)))![0].replace(/^/, html.includes(`aria-label="Filter by ${what}"`) ? "" : "MISSING");
  const chips = (html: string, what: string) => [...facet(html, what).matchAll(/<a class="(chip[^"]*)"(?: aria-current="true")? href="([^"]*)">([^<]*)<span>(\d+)<\/span><\/a>/g)].map((m) => ({ on: m[1] === "chip selected", href: m[2]!.replace(/&amp;/g, "&"), text: m[3]!.trim().replace(/&amp;/g, "&"), count: Number(m[4]) }));
  const cards = (html: string) => [...html.matchAll(/<h[23]>([^<]+)<\/h[23]><p class="prize-cost">/g)].map((m) => m[1]!);
  const pills = (html: string) => [...html.matchAll(/<a class="store-pill" aria-label="Remove filter: ([^"]*)" href="([^"]*)">/g)].map((m) => [m[1]!.replace(/&amp;/g, "&"), m[2]!.replace(/&amp;/g, "&")]);
  const count = (html: string) => /<p class="store-result-count" role="status">([^<]*)<\/p>/.exec(html)![1];

  it("Premium gifts lists its types and brands as links with counts, nothing chosen and no pills", async () => {
    const page = await storePageHtml({ category: "premium_gifts" });
    expect(chips(page, "type").map((c) => `${c.text} ${c.count}`)).toEqual(["All types 8", "Tech & Audio 2", "Drinkware 2", "Desk & Office 2", "Travel & Carry 1", "Apparel 1"]);
    expect(chips(page, "brand").map((c) => `${c.text} ${c.count}`)).toEqual(["All brands 8", "Carhartt 1", "Hydro Flask 1", "JBL 2", "Logitech 2", "YETI 2"]);
    expect(chips(page, "brand").filter((c) => c.on).map((c) => c.text)).toEqual(["All brands"]);
    expect(chips(page, "type").find((c) => c.text === "Drinkware")!.href).toBe("/rewards/premium-gifts?product_type=drinkware");
    expect(count(page)).toBe("8 rewards");
    expect(pills(page)).toEqual([]);
    expect(page).not.toContain("Clear all");
  });

  it("a brand shows only its rewards, is marked as chosen, stays in the toolbar form and gets a pill", async () => {
    const page = await storePageHtml({ category: "premium_gifts", brand: "  yeti " });
    expect(cards(page).sort()).toEqual(["YETI Daytrip 5L Lunch Box", "YETI Rambler 20 oz Tumbler"]);
    expect(count(page)).toBe("2 rewards");
    // A second tap on the one that's on takes it off.
    expect(facet(page, "brand")).toContain('<a class="chip selected" aria-current="true" href="/rewards/premium-gifts">YETI <span>2</span></a>');
    expect(page).toContain('<input type="hidden" name="brand" value="YETI"/>');
    expect(pills(page)).toEqual([["YETI", "/rewards/premium-gifts"]]);
    // The types count what the brand leaves; the brands still offer the others.
    expect(chips(page, "type").map((c) => `${c.text} ${c.count}`)).toEqual(["All types 2", "Drinkware 1", "Travel & Carry 1"]);
    expect(chips(page, "brand")).toHaveLength(6);
  });

  it("combines: brand, type, search, points, stock, sort and Group by brand, each kept by every link and the form", async () => {
    const page = await storePageHtml({ category: "premium_gifts", brand: "Logitech", product_type: "desk_office", q: "logitech", min: "1000", max: "1300", stock: "1", sort: "points_desc", view: "brand" });
    expect(cards(page)).toEqual(["Logitech MX Master 4 Wireless Mouse"]);
    expect(page).toContain('<input type="hidden" name="product_type" value="desk_office"/>');
    expect(pills(page).map((p) => p[0])).toEqual(["Desk & Office", "Logitech", "“logitech”", "1,000 to 1,300 points", "In stock"]);
    expect(pills(page)[1]![1]).toBe("/rewards/premium-gifts?q=logitech&product_type=desk_office&min=1000&max=1300&stock=1&sort=points_desc&view=brand");
    expect(page).toContain('<a class="store-clear" href="/rewards/premium-gifts?sort=points_desc&amp;view=brand">Clear all</a>');
    expect(count(page)).toBe("1 reward");
  });

  it("an unknown or empty brand and an unknown type are ignored, not an error", async () => {
    const queries: Record<string, string>[] = [{ brand: "Nobody" }, { brand: "" }, { product_type: "weapons" }, { brand: "Sonos" }];
    for (const query of queries) {
      const page = await storePageHtml({ category: "premium_gifts", ...query });
      expect(count(page)).toBe("8 rewards");
      expect(pills(page)).toEqual([]);
      expect(page).not.toContain('name="brand"');
    }
  });

  it("choices that leave nothing keep their chips (at 0) and pills, and say how to get back", async () => {
    const page = await storePageHtml({ category: "premium_gifts", brand: "JBL", product_type: "apparel" });
    expect(cards(page)).toEqual([]);
    expect(count(page)).toBe("0 rewards");
    expect(page).toContain("Nothing matches these filters. Take one off above, or clear them all.");
    expect(chips(page, "brand").find((c) => c.on)).toMatchObject({ text: "JBL", count: 0 });
    expect(chips(page, "type").find((c) => c.on)).toMatchObject({ text: "Apparel", count: 0 });
    expect(pills(page)).toHaveLength(2);
  });

  it("a brand spelled two ways is one chip with the right count, whatever the other filters leave", async () => {
    // The page's first one says "JBL"; the search leaves only the other.
    ctx.store.prizes.find((p) => p.name === "JBL Charge 6")!.brand = " jbl ";
    const page = await storePageHtml({ category: "premium_gifts", brand: "jbl", q: "charge" });
    expect(cards(page)).toEqual(["JBL Charge 6"]);
    expect(chips(page, "brand").map((c) => `${c.text} ${c.count}${c.on ? " on" : ""}`)).toEqual(["All brands 1", "JBL 1 on"]);
    expect(pills(page).map((p) => p[0])).toEqual(["JBL", "“charge”"]);
  });

  it("a gift card group nothing is in (an old link) is ignored: every card shows, and the toolbar doesn't keep it", async () => {
    for (const group of [null, "fashion"]) {
      ctx.store.prizes.find((p) => p.name === "Coffee gift card")!.giftCardGroup = group;
      const page = await storePageHtml({ category: "gift_cards", group: "no_such_group" });
      expect(cards(page)).toContain("Coffee gift card");
      expect(page).not.toContain("no_such_group");
    }
  });

  it("All rewards has both, with sized clothing under Apparel; the other categories have brands but no product types", async () => {
    const all = await storePageHtml();
    expect(chips(all, "type").at(-1)).toMatchObject({ text: "Apparel", count: 2 });
    expect(chips(all, "type")[1]).toMatchObject({ text: "Gift cards", count: 1 });
    expect(cards(await storePageHtml({ product_type: "gift_cards" }))).toEqual(["Coffee gift card"]);
    // Premium gifts has no gift cards, so there it's ignored.
    expect(pills(await storePageHtml({ category: "premium_gifts", product_type: "gift_cards" }))).toEqual([]);
    expect(cards(await storePageHtml({ product_type: "apparel" })).sort()).toEqual(["Carhartt Knit Cuffed Beanie", "Team T-shirt"]);
    const cardsPage = await storePageHtml({ category: "gift_cards", product_type: "drinkware" });
    expect(cardsPage).not.toContain('aria-label="Filter by type"');
    expect(chips(cardsPage, "brand").length).toBeGreaterThan(1);
    expect(cards(cardsPage)).toContain("Coffee gift card");
    expect(pills(cardsPage)).toEqual([]);
  });

  it("a long list of brands is a menu that opens in place, closed at first, naming the one chosen", async () => {
    const base = ctx.store.prizes.find((p) => p.name === "Coffee gift card")!;
    ctx.store.prizes.push(...Array.from({ length: MAX_BRAND_CHIPS + 3 }, (_, i): Prize => ({ ...base, id: `card-${i}`, name: `Card ${i}`, brand: `Shop ${String(i).padStart(2, "0")}` })));
    const page = await storePageHtml({ category: "gift_cards" });
    expect(facet(page, "brand")).toMatch(/<details class="store-brand-menu"><summary class="chip">All brands <span>16<\/span><\/summary>/);
    expect(chips(page, "brand")).toHaveLength(MAX_BRAND_CHIPS + 5);
    const chosen = await storePageHtml({ category: "gift_cards", brand: "shop 03" });
    expect(facet(chosen, "brand")).toContain('<summary class="chip selected">Shop 03 <span>1</span></summary>');
    expect(cards(chosen)).toEqual(["Card 3"]);
  });

  it("a card: the brand as an eyebrow above the name, and a badge with the kind of product", async () => {
    const page = await storePageHtml({ category: "premium_gifts", brand: "YETI", product_type: "drinkware" });
    expect(page).toContain('<span class="prize-tag">Drinkware</span>');
    expect(page).toContain('<p class="store-card-brand muted small">YETI</p><h2>YETI Rambler 20 oz Tumbler</h2>');
    // Sized clothing has the badge the filter files it under.
    expect(await storePageHtml({ q: "t-shirt" })).toContain('<span class="prize-tag">Apparel</span>');
    // Without a product type: its category where categories mix, nothing on its own page.
    ctx.store.prizes.find((p) => p.name === "YETI Rambler 20 oz Tumbler")!.productType = null;
    expect(await storePageHtml({ brand: "YETI", q: "rambler" })).toContain('<span class="prize-tag">Premium gifts</span>');
    expect(await storePageHtml({ category: "premium_gifts", brand: "YETI", q: "rambler" })).not.toContain('<span class="prize-tag">Premium gifts</span>');
  });

  it("never shows where or how we buy a gift: no link, store, price group, cost or note", async () => {
    const page = `${await storePageHtml()}${await storePageHtml({ category: "premium_gifts", brand: "Logitech" })}`;
    for (const s of ctx.store.sourcing.values()) {
      for (const secret of [s.buyUrl, s.backupBuyUrl, s.priceSource, s.notes]) if (secret) expect(page).not.toContain(secret.replace(/&/g, "&amp;"));
    }
    for (const secret of ["logitech.com", "Best Buy", "Target", "$50-150", "Under $50", "119.99"]) expect(page, secret).not.toContain(secret);
  });
});
