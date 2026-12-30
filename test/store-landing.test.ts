/**
 * The Rewards home's brands, pill bar and links (Avi, Dec 30, 2026): which brands get a tile or a pill,
 * where every choice's link goes (always /rewards, always keeping the rest), what one more tap does, and
 * the page a member sees. MemoryStore with fake data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { brandOptions, NO_FILTERS, parseShopFilters, SHOP_SORTS, type FilterOption, type ShopFilters } from "@/lib/points/catalogue";
import { PRODUCT_TYPES } from "@/lib/points/product-types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { BRAND_PILLS, brandPills, CLEAR_FILTERS, hiddenFields, HOME_BRANDS, homeBrands, homeHref, SORT_PILLS } from "@/lib/shop/storefront";
import { renderHtml } from "./render";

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
const { default: RewardsPage } = await import("@/app/rewards/page");

const NOW = new Date("2026-12-30T10:00:00Z");
const f = (over: Partial<ShopFilters>): ShopFilters => ({ ...NO_FILTERS, ...over });
const EVERYTHING = f({ query: "mug", brand: "Barnes & Noble", productType: "drinkware", minPoints: 50, maxPoints: 900, inStockOnly: true, sort: "newest", byBrand: true });

const base = premiumShelfRows({ now: NOW, published: "all" }).prizes[0]!;
let n = 0;
const reward = (brand: string | null, over: Partial<Prize> = {}): Prize => ({ ...base, id: `r-${++n}`, name: `Reward ${n}`, brand, ...over });
const many = (brand: string, count: number, over: Partial<Prize> = {}) => Array.from({ length: count }, () => reward(brand, over));

describe("the brand tiles: which brands", () => {
  it("those with the most rewards in the shop, ties A to Z, eight at most, the same whatever order they come in", () => {
    const prizes = [...many("Zeta", 3), ...many("alpha", 2), ...many("Beta", 2), ...many("Omega", 5), ...["I", "H", "G", "F", "E", "D", "C"].flatMap((b) => many(b, 1))];
    const want = ["Omega 5", "Zeta 3", "alpha 2", "Beta 2", "C 1", "D 1", "E 1", "F 1"];
    expect(want).toHaveLength(HOME_BRANDS);
    for (const list of [prizes, [...prizes].reverse()]) expect(homeBrands(list).map((b) => `${b.label} ${b.count}`)).toEqual(want);
  });

  it("a brand is counted once, ignoring case and extra spaces; no brand isn't one", () => {
    const prizes = [reward("Hydro Flask"), reward("  hydro   FLASK "), reward("HYDRO FLASK"), ...many("JBL", 2), reward(null), reward("   ")];
    expect(homeBrands(prizes).map((b) => [b.value, b.count])).toEqual([["Hydro Flask", 3], ["JBL", 2]]);
  });

  it("drafts, archived and out-of-stock-hidden rewards don't count, and gift cards do", () => {
    const prizes = [...many("Hidden", 4, { stockHidden: true }), ...many("Draft", 4, { isPublished: false }), ...many("Archived", 4, { isArchived: true }), ...many("Shown", 1), ...many("Cards", 2, { type: "gift_card", category: "gift_cards" })];
    expect(homeBrands(prizes).map((b) => `${b.label} ${b.count}`)).toEqual(["Cards 2", "Shown 1"]);
    expect(homeBrands([])).toEqual([]);
  });
});

describe("the brand pills", () => {
  const options = brandOptions(["A", "B", "C", "D", "E", "F", "G", "H"].flatMap((b, i) => many(b, 8 - i)));
  const labels = (list: readonly FilterOption[]) => list.map((o) => o.value);

  it("the brands with the most of what the other filters leave; one picked from More brands joins them", () => {
    expect(labels(brandPills(options, null))).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(brandPills(options, null)).toHaveLength(BRAND_PILLS);
    expect(labels(brandPills(options, "B"))).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(labels(brandPills(options, "H"))).toEqual(["A", "B", "C", "D", "E", "F", "H"]);
  });
});

describe("the home's links", () => {
  it("always /rewards, with every choice; the defaults left out; never a category or its subcategory", () => {
    expect(homeHref(NO_FILTERS)).toBe("/rewards");
    expect(homeHref(EVERYTHING)).toBe("/rewards?q=mug&brand=Barnes+%26+Noble&product_type=drinkware&min=50&max=900&stock=1&sort=newest&view=brand");
    expect(homeHref(EVERYTHING, { brand: null })).toBe("/rewards?q=mug&product_type=drinkware&min=50&max=900&stock=1&sort=newest&view=brand");
    expect(homeHref(EVERYTHING, CLEAR_FILTERS)).toBe("/rewards?sort=newest&view=brand");
    expect(homeHref(f({ category: "gift_cards", group: "fashion", sort: "featured" }))).toBe("/rewards");
    expect(homeHref(f({ productType: "gift_cards" }))).toBe("/rewards?product_type=gift_cards");
  });

  it("reads back as the same choices: every sort, every type, a brand with an ampersand", () => {
    const back = (href: string) => parseShopFilters(Object.fromEntries(new URLSearchParams(href.split("?")[1] ?? "")));
    for (const sort of SHOP_SORTS) expect(back(homeHref(f({ sort }))).sort).toBe(sort);
    for (const productType of ["gift_cards", ...PRODUCT_TYPES] as const) expect(back(homeHref(f({ productType }))).productType).toBe(productType);
    expect(back(homeHref(EVERYTHING))).toEqual(EVERYTHING);
  });

  it("invalid, empty and repeated values: ignored, or the first one counts", () => {
    for (const bad of ["", "cheapest", "POINTS_ASC", " points_asc"]) expect(homeHref(parseShopFilters({ sort: bad })), bad).toBe("/rewards");
    for (const bad of ["", "weapons", "Gift_Cards", "gift-cards"]) expect(homeHref(parseShopFilters({ product_type: bad })), bad).toBe("/rewards");
    expect(homeHref(parseShopFilters({ brand: "  ", min: "-5", max: "1e3", stock: "yes", view: "grid", q: " " }))).toBe("/rewards");
    expect(homeHref(parseShopFilters({ sort: ["points_desc", "newest"], brand: ["JBL", "Bose"], product_type: ["wellness", "apparel"] }))).toBe("/rewards?brand=JBL&product_type=wellness&sort=points_desc");
  });

  it("a form keeps every other choice as hidden fields", () => {
    expect(hiddenFields(homeHref(EVERYTHING), ["min", "max"])).toEqual([["q", "mug"], ["brand", "Barnes & Noble"], ["product_type", "drinkware"], ["stock", "1"], ["sort", "newest"], ["view", "brand"]]);
    expect(hiddenFields("/rewards", ["q"])).toEqual([]);
  });
});

describe("the page (member GET)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
    const rows = premiumShelfRows({ now: NOW, published: "all" });
    ctx.store.prizes.push(...rows.prizes);
    for (const s of rows.sourcing) ctx.store.sourcing.set(s.prizeId, s);
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const home = async (query: Record<string, string | string[]> = {}) => (await renderHtml(RewardsPage({ searchParams: Promise.resolve(query) }))).replace(/&amp;/g, "&");
  /** The part of the page after `aria-label="…"`, up to the end of that nav. */
  const nav = (html: string, label: string) => html.slice(html.indexOf(`aria-label="${label}"`), html.indexOf("</nav>", html.indexOf(`aria-label="${label}"`)));
  const chips = (part: string) => [...part.matchAll(/<a class="(chip[^"]*)"( aria-current="true")? href="([^"]*)">([^<]*?)(?: <span>([\d,]+)<\/span>)?<\/a>/g)].map((m) => ({ on: m[1] === "chip selected" && Boolean(m[2]), href: m[3]!, text: m[4]!, count: m[5] ? Number(m[5]) : null }));
  const find = (html: string, label: string, text: string) => chips(nav(html, label)).find((c) => c.text === text)!;
  const tiles = (html: string) => [...html.matchAll(/<a class="store-brand( selected)?"( aria-current="true")? href="([^"]*)"><span class="store-brand-name">([^<]*)<\/span> <span class="store-brand-count">([^<]*)</g)].map((m) => ({ on: Boolean(m[1] && m[2]), href: m[3]!, text: m[4]!, count: m[5]! }));
  const cards = (html: string) => [...html.matchAll(/<h3>([^<]+)<\/h3><p class="prize-cost">/g)].map((m) => m[1]!);
  const count = (html: string) => /<p class="store-result-count" role="status">([^<]*)<\/p>/.exec(html)![1];
  const SORT = "Sort and more filters";
  const TYPE = "Filter by type";
  const BRAND = "Filter by brand";

  it("eight brand tiles, then one pill bar, then one grid of everything, ungrouped, featured first", async () => {
    const page = await home();
    expect(tiles(page).map((t) => `${t.text} · ${t.count}`)).toEqual(["JBL · 7 items", "Apple · 6 items", "Breville · 6 items", "Logitech · 5 items", "Bose · 3 items", "Cotopaxi · 3 items", "Dyson · 3 items", "Ninja · 3 items"]);
    const order = ['class="store-hero"', 'class="store-tiles"', 'class="store-brands"', 'class="store-pillbar"', 'class="store-results"', 'class="store-grid"'].map((c) => page.indexOf(c));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(page.split('class="store-grid"')).toHaveLength(2);
    expect(page.split('class="store-pillbar"')).toHaveLength(2);
    expect(page).not.toContain('class="brand-heading"');
    const shop = (await ctx.store.listPrizes()).filter((p) => !p.stockHidden);
    expect(cards(page)).toHaveLength(shop.length);
    expect(count(page)).toBe(`${shop.length} rewards`);
    // The two out of stock on Dec 30 are never there.
    expect(page).not.toContain("Ember Mug 2, 10 oz");
    expect(page).not.toContain("Nintendo Switch 2");
  });

  it("sort pills reorder the whole grid; a tap on the one that's on goes back to Featured; no Most redeemed", async () => {
    const page = await home();
    expect(chips(nav(page, SORT)).map((c) => c.text)).toEqual(["Featured", "Points: low to high", "Points: high to low", "Newest first", "In stock", "Group by brand"]);
    expect(SORT_PILLS).toHaveLength(4);
    expect(find(page, SORT, "Featured")).toMatchObject({ on: true, href: "/rewards" });
    expect(page).not.toMatch(/most redeemed/i);
    const low = await home({ sort: "points_asc" });
    expect(find(low, SORT, "Points: low to high")).toMatchObject({ on: true, href: "/rewards" });
    expect(find(low, SORT, "Featured").on).toBe(false);
    const costs = (html: string) => [...html.matchAll(/<p class="prize-cost">(?:<span class="muted">from <\/span>)?<strong>([\d,]+)</g)].map((m) => Number(m[1]!.replace(/,/g, "")));
    expect(costs(low)).toHaveLength(cards(page).length);
    expect(costs(low)).toEqual([...costs(low)].sort((a, b) => a - b));
    expect(costs(await home({ sort: "points_desc" }))).toEqual([...costs(low)].reverse());
    // An older sort in a link still works and shows as chosen.
    const byName = await home({ sort: "name" });
    expect(find(byName, SORT, "Name (A to Z)")).toMatchObject({ on: true, href: "/rewards" });
    expect(cards(byName)[0]).toBe("AeroPress Original Coffee Maker");
  });

  it("a brand from its tile, its pill or More brands: only its rewards, on in all three, and one more tap clears it", async () => {
    const page = await home();
    for (const link of [tiles(page).find((t) => t.text === "Apple")!, find(page, BRAND, "Apple")]) expect(link).toMatchObject({ on: false, href: "/rewards?brand=Apple" });
    const apple = await home({ brand: " apple " });
    expect(cards(apple)).toHaveLength(6);
    expect(cards(apple).every((name) => name.startsWith("Apple "))).toBe(true);
    for (const link of [tiles(apple).find((t) => t.text === "Apple")!, find(apple, BRAND, "Apple")]) expect(link).toMatchObject({ on: true, href: "/rewards" });
    expect(apple).toContain('<a class="store-pill" aria-label="Remove filter: Apple" href="/rewards">');
    expect(tiles(apple).filter((t) => t.on)).toHaveLength(1);
    // Not one of the six: it gets a pill of its own, on, and the menu still has every brand.
    expect(chips(nav(page, BRAND).split("<details")[0]!).map((c) => c.text)).toEqual(["All brands", "JBL", "Apple", "Breville", "Logitech", "Bose", "Cotopaxi"]);
    const yeti = await home({ brand: "YETI" });
    expect(chips(nav(yeti, BRAND).split("<details")[0]!).at(-1)).toMatchObject({ text: "YETI", on: true, href: "/rewards", count: 2 });
    const menu = nav(yeti, BRAND).split("<details")[1]!;
    const all = brandOptions(await ctx.store.listPrizes());
    expect(chips(menu).map((c) => c.text)).toEqual(all.map((o) => o.label));
    expect(all.length).toBeGreaterThan(40);
    expect(menu).toContain('<span class="visually-hidden">Find a brand</span>');
  });

  it("types: gift cards first, then the product types; together with a brand and a sort", async () => {
    const page = await home();
    expect(chips(nav(page, TYPE)).map((c) => c.text)).toEqual(["All types", "Gift cards", "Tech & Audio", "Drinkware", "Desk & Office", "Home & Kitchen", "Coffee & Food", "Travel & Carry", "Wellness", "Apparel"]);
    expect(find(page, TYPE, "Gift cards")).toMatchObject({ href: "/rewards?product_type=gift_cards", count: 1 });
    expect(cards(await home({ product_type: "gift_cards" }))).toEqual(["Coffee gift card"]);
    const both = await home({ product_type: "coffee_food", brand: "Breville", sort: "points_asc" });
    expect(cards(both)).toEqual(["Breville IQ Kettle", "Breville Smart Grinder Pro", "Breville Bambino Espresso Machine", "Breville Barista Express"]);
    expect(find(both, TYPE, "Coffee & Food")).toMatchObject({ on: true, href: "/rewards?brand=Breville&sort=points_asc" });
    // One brand left, with a pill of its own: nothing more to choose from.
    const giftCards = await home({ product_type: "gift_cards" });
    expect(nav(giftCards, BRAND)).not.toContain("More brands");
    // A tile's count follows the other choices too; the eight brands stay the same.
    expect(tiles(giftCards).map((t) => `${t.text} · ${t.count}`)).toEqual(["JBL", "Apple", "Breville", "Logitech", "Bose", "Cotopaxi", "Dyson", "Ninja"].map((b) => `${b} · 0 items`));
    expect(tiles(both).find((t) => t.text === "Breville")).toMatchObject({ on: true, count: "4 items" });
    // A count is what picking it leaves, with the rest as it is.
    expect(find(both, TYPE, "Home & Kitchen")).toMatchObject({ on: false, count: 2, href: "/rewards?brand=Breville&product_type=home_kitchen&sort=points_asc" });
    expect(find(both, SORT, "Newest first").href).toBe("/rewards?brand=Breville&product_type=coffee_food&sort=newest");
  });

  it("points, stock and search: kept by every link and both forms, each with a pill that takes off only itself", async () => {
    const page = await home({ q: "speaker", min: "500", max: "2000", stock: "1", brand: "Sonos", sort: "newest" });
    expect(cards(page)).toEqual(["Sonos Roam 2"]);
    const pills = [...page.matchAll(/<a class="store-pill" aria-label="Remove filter: ([^"]*)" href="([^"]*)">/g)].map((m) => [m[1], m[2]]);
    expect(pills).toEqual([
      ["Sonos", "/rewards?q=speaker&min=500&max=2000&stock=1&sort=newest"],
      ["“speaker”", "/rewards?brand=Sonos&min=500&max=2000&stock=1&sort=newest"],
      ["500 to 2,000 points", "/rewards?q=speaker&brand=Sonos&stock=1&sort=newest"],
      ["In stock", "/rewards?q=speaker&brand=Sonos&min=500&max=2000&sort=newest"],
    ]);
    expect(page).toContain('<a class="store-clear" href="/rewards?sort=newest">Clear all</a>');
    const search = /<form class="store-search"[\s\S]*?<\/form>/.exec(page)![0];
    expect(search).toContain('name="q" value="speaker"');
    for (const [name, value] of [["brand", "Sonos"], ["min", "500"], ["max", "2000"], ["stock", "1"], ["sort", "newest"]]) expect(search).toContain(`<input type="hidden" name="${name}" value="${value}"/>`);
    const range = /<form class="store-range"[\s\S]*?<\/form>/.exec(page)![0];
    expect(range).toContain('action="/rewards"');
    for (const [name, value] of [["q", "speaker"], ["brand", "Sonos"], ["stock", "1"], ["sort", "newest"]]) expect(range).toContain(`<input type="hidden" name="${name}" value="${value}"/>`);
    expect(range).toMatch(/name="min" value="500"/);
    expect(page).toContain('<summary class="chip selected"><span class="store-menu-label">Points range</span><span class="store-menu-short" aria-hidden="true">Range</span></summary>');
  });

  it("Group by brand is opt-in and keeps the rest", async () => {
    const grouped = await home({ view: "brand", product_type: "tech_audio" });
    expect(grouped).toMatch(/<h2 class="brand-heading" id="brand-jbl">JBL <span class="muted small">7<\/span><\/h2>/);
    expect(find(grouped, SORT, "Group by brand")).toMatchObject({ on: true, href: "/rewards?product_type=tech_audio" });
  });

  it("nothing matches: says so, with one tap to clear; a made-up brand or type is ignored", async () => {
    const none = await home({ q: "submarine", brand: "JBL", sort: "newest" });
    expect(cards(none)).toEqual([]);
    expect(count(none)).toBe("0 rewards");
    expect(none).toContain("Nothing matches “submarine”. Try another word or clear the search.");
    expect(none).toContain('<a class="button secondary small" href="/rewards?sort=newest">Clear all filters</a>');
    const all = cards(await home()).length;
    for (const query of [{ brand: "Nobody" }, { product_type: "weapons" }, { brand: "" }, { min: "abc" }] as Record<string, string>[]) {
      const page = await home(query);
      expect(cards(page), JSON.stringify(query)).toHaveLength(all);
      expect(page).not.toContain("store-pill\"");
    }
  });

  it("an empty shop says so, without brand tiles or filters that lead nowhere", async () => {
    ctx.store.prizes = [];
    const page = await home();
    expect(page).toContain("Nothing here yet.");
    expect(page).not.toContain('class="store-brands"');
    expect(page).not.toContain(BRAND);
  });

  it("never shows how a gift is bought, to a member", async () => {
    const page = await home();
    for (const s of ctx.store.sourcing.values()) for (const secret of [s.buyUrl, s.backupBuyUrl, s.priceSource, s.notes]) if (secret) expect(page).not.toContain(secret);
    for (const secret of ["Best Buy", "Crutchfield", "Target", "$50-150", "Under $50"]) expect(page, secret).not.toContain(secret);
  });
});
