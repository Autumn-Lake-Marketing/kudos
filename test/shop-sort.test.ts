/**
 * Rewards "Sort by" (?sort=) and "Group by brand" (?view=brand): the pure helpers and the member
 * page (every tab, links keep the choice, empty states). MemoryStore with fake data only.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Prize } from "@/lib/domain/types";
import { adminOrder, giftCardOrder, groupByBrand, MORE_BRANDS_LABEL, NO_FILTERS, parseShopFilters, parseShopSort, shopHref, sortPrizes } from "@/lib/points/catalogue";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows } from "@/lib/seed/premium-shelf";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
  getUserStore: async () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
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

const NOW = new Date("2026-11-29T10:00:00Z");
let n = 0;
function prize(name: string, fields: Partial<Prize> = {}): Prize {
  n += 1;
  return {
    id: `p-${String(n).padStart(3, "0")}`,
    type: "custom",
    category: "experiences",
    name,
    description: "",
    brand: null,
    pointCost: 100,
    stock: null,
    isPublished: true,
    isArchived: false,
    isExample: false,
    sortOrder: n,
    denominations: [],
    variants: [],
    images: [],
    createdAt: NOW,
    ...fields,
  } as Prize;
}
const names = (list: readonly Prize[]) => list.map((p) => p.name);

describe("parseShopSort / parseShopFilters", () => {
  it("knows the five sorts; anything else is featured", () => {
    for (const s of ["featured", "points_asc", "points_desc", "brand", "name"]) expect(parseShopSort(s)).toBe(s);
    for (const s of ["", "price", "POINTS_ASC", "name;drop", undefined, null]) expect(parseShopSort(s)).toBe("featured");
    expect(parseShopSort(["name", "brand"])).toBe("name");
    expect(parseShopFilters({ sort: "points_desc", view: "brand" })).toMatchObject({ sort: "points_desc", byBrand: true });
    expect(parseShopFilters({ sort: "bogus", view: "grid" })).toMatchObject({ sort: "featured", byBrand: false });
  });
});

describe("sortPrizes", () => {
  const sale = prize("Speaker", { type: "premium_gift", category: "premium_gifts", brand: "JBL", pointCost: 1695, salePointCost: 1500, saleEndsAt: new Date("2026-12-01T21:59:00Z") });
  const ended = prize("Old sale", { type: "premium_gift", category: "premium_gifts", brand: "Acme", pointCost: 1000, salePointCost: 10, saleEndsAt: new Date("2026-11-01T00:00:00Z") });
  const mug = prize("mug", { brand: "Ember", pointCost: 1500 });
  const lamp = prize("Lamp", { brand: "acme", pointCost: 1500 });
  const pto = prize("Extra day off", { pointCost: 50 });
  const list = [sale, ended, mug, lamp, pto];

  it("featured keeps the order it's given (admin order, or the Gift cards tab's)", () => {
    expect(names(sortPrizes([...list].reverse(), "featured", 0.1, NOW))).toEqual(names(list));
    expect(sortPrizes(list, "featured", 0.1, NOW, giftCardOrder)).toEqual([...list].sort(giftCardOrder));
  });

  it("points use the sale points while a sale is on (not after), ties by name", () => {
    expect(names(sortPrizes(list, "points_asc", 0.1, NOW))).toEqual(["Extra day off", "Old sale", "Lamp", "mug", "Speaker"]);
    expect(names(sortPrizes(list, "points_desc", 0.1, NOW))).toEqual(["Lamp", "mug", "Speaker", "Old sale", "Extra day off"]);
    // After the sale ends the speaker is back at 1,695.
    expect(names(sortPrizes(list, "points_desc", 0.1, new Date("2026-12-05T00:00:00Z")))[0]).toBe("Speaker");
  });

  it("brand is A to Z ignoring case, then name; no brand last", () => {
    expect(names(sortPrizes(list, "brand", 0.1, NOW))).toEqual(["Lamp", "Old sale", "mug", "Speaker", "Extra day off"]);
  });

  it("name is A to Z ignoring case", () => {
    expect(names(sortPrizes(list, "name", 0.1, NOW))).toEqual(["Extra day off", "Lamp", "mug", "Old sale", "Speaker"]);
  });

  it("an unknown sort read from the URL is featured", () => {
    expect(sortPrizes(list, parseShopSort("cheapest"), 0.1, NOW)).toEqual([...list].sort(adminOrder));
  });

  it("doesn't change the list it was given", () => {
    const copy = [...list];
    sortPrizes(list, "name", 0.1, NOW);
    expect(list).toEqual(copy);
  });
});

describe("groupByBrand", () => {
  it("a section per brand with 2+ items (A to Z, in the given order, with a count); singles and no brand in a last \"More brands\" (A to Z)", () => {
    const items = [
      prize("Flip 7", { brand: "JBL" }),
      prize("Tumbler", { brand: "YETI" }),
      prize("Go 4", { brand: "jbl " }),
      prize("Kindle", { brand: "Amazon" }),
      prize("Day off"),
      prize("Lunch box", { brand: "YETI" }),
      prize("Belt bag", { brand: "lululemon" }),
      prize("Card", { brand: "1-800-PetSupplies" }),
    ];
    const sections = groupByBrand(items);
    expect(sections.map((s) => [s.label, s.count, names(s.prizes)])).toEqual([
      ["JBL", 2, ["Flip 7", "Go 4"]],
      ["YETI", 2, ["Tumbler", "Lunch box"]],
      [MORE_BRANDS_LABEL, 4, ["Card", "Kindle", "Belt bag", "Day off"]],
    ]);
    expect(sections.at(-1)!.brand).toBeNull();
    expect(sections.reduce((sum, s) => sum + s.count, 0)).toBe(items.length);
  });

  it("163 one-of-a-kind gift cards make one section, not 163 headings", () => {
    const cards = Array.from({ length: 163 }, (_, i) => prize(`Card ${i}`, { type: "gift_card", category: "gift_cards", brand: `Brand ${String(i).padStart(3, "0")}` }));
    const sections = groupByBrand(cards);
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({ label: MORE_BRANDS_LABEL, count: 163 });
  });

  it("nothing in, nothing out", () => {
    expect(groupByBrand([])).toEqual([]);
  });
});

describe("shopHref", () => {
  it("keeps sort and view through category, subcategory, search and filter links; leaves the defaults out", () => {
    const f = { ...NO_FILTERS, sort: "points_asc" as const, byBrand: true, query: "mug" };
    expect(shopHref("/rewards", f, { category: "gift_cards", group: null })).toBe("/rewards?q=mug&category=gift_cards&sort=points_asc&view=brand");
    expect(shopHref("/rewards", { ...f, category: "gift_cards" }, { group: "food_and_drink" })).toBe("/rewards?q=mug&category=gift_cards&group=food_and_drink&sort=points_asc&view=brand");
    expect(shopHref("/rewards", f, { query: null, minPoints: null, maxPoints: null, inStockOnly: false })).toBe("/rewards?sort=points_asc&view=brand");
    expect(shopHref("/rewards", NO_FILTERS, {})).toBe("/rewards");
    expect(shopHref("/prizes", { ...NO_FILTERS, sort: "featured", byBrand: false }, { category: "apparel" })).toBe("/prizes?category=apparel");
  });
});

describe("Rewards with sort and grouping (member GET)", () => {
  /** The page an old /rewards?… link lands on: All rewards, or the category's page (test/store-pages.ts). */
  const html = (q: Record<string, string> = {}) => storePageHtml(q);

  beforeEach(() => {
    // The page reads the clock (a sale counts while it's on); the shelf's sale ends 2026-12-01, so
    // pin "now" to NOW like the shelf rows, or this test would start failing once that date passed.
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
    const shelf = premiumShelfRows({ now: NOW, published: ["jbl-charge-6", "jbl-flip-7", "jbl-go-4", "yeti-rambler-20-oz-tumbler", "ember-mug-2-10-oz"] });
    ctx.store.prizes.push(...shelf.prizes);
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the Sort by select and the Group by brand checkbox in the filter form, with the current choice", async () => {
    const page = await html({ sort: "name", view: "brand" });
    expect(page).toContain('<select name="sort">');
    for (const label of ["Featured", "Points: low to high", "Points: high to low", "Brand (A to Z)", "Name (A to Z)", "Newest first"]) expect(page).toContain(label);
    expect(page).toContain('<option value="name" selected="">Name (A to Z)</option>');
    expect(page).toMatch(/<input type="checkbox" name="view" checked="" value="brand"\/> Group by brand/);
  });

  it("sorts every tab: premium gifts by points (sale points count), by name, by brand", async () => {
    const at = (page: string, list: string[]) => list.map((w) => page.indexOf(`>${w}</h2>`));
    const increasing = (xs: number[]) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]!));
    // Sale points: Go 4 345, YETI 375 (no sale), Ember 965, Flip 7 1,070, Charge 6 1,500.
    const bySalePoints = ["JBL Go 4", "YETI Rambler 20 oz Tumbler", "Ember Mug 2, 10 oz", "JBL Flip 7", "JBL Charge 6"];
    expect(increasing(at(await html({ category: "premium_gifts", sort: "points_asc" }), bySalePoints))).toBe(true);
    expect(increasing(at(await html({ category: "premium_gifts", sort: "points_desc" }), [...bySalePoints].reverse()))).toBe(true);
    expect(increasing(at(await html({ category: "premium_gifts", sort: "name" }), ["Ember Mug 2, 10 oz", "JBL Charge 6", "JBL Flip 7", "JBL Go 4", "YETI Rambler 20 oz Tumbler"]))).toBe(true);
    expect(increasing(at(await html({ sort: "brand" }), ["Ember Mug 2, 10 oz", "Coffee gift card", "Donate to a local food bank", "JBL Charge 6", "YETI Rambler 20 oz Tumbler", "Extra PTO half-day"]))).toBe(true);
    expect(increasing(at(await html({ category: "experiences", sort: "points_desc" }), ["Extra PTO half-day", "Team lunch on us", "Pick the next team playlist"]))).toBe(true);
  });

  it("groups by brand with headings and counts; the gift cards tab's single brands go into More brands", async () => {
    const page = await html({ view: "brand" });
    expect(page).toMatch(/<h2 class="brand-heading" id="brand-jbl">JBL <span class="muted small">3<\/span><\/h2>/);
    expect(page).toContain(`>${MORE_BRANDS_LABEL} <span class="muted small">`);
    expect(page.indexOf('id="brand-jbl"')).toBeLessThan(page.indexOf(`id="brand-more-brands"`));
    const cards = await html({ category: "gift_cards", view: "brand", sort: "name" });
    expect(cards).toContain('class="brand-heading"');
  });

  it("subcategory chips and Clear filters keep the sort and grouping (the category is in the path now)", async () => {
    // Category pills became the home's tiles (plain links to each category's page); an old link
    // with a category and choices keeps them (the redirect, below).
    const page = await html({ sort: "points_desc", view: "brand", q: "jbl" });
    expect(page).toContain('href="/rewards/all?sort=points_desc&amp;view=brand"');
    await expect(RewardsPage({ searchParams: Promise.resolve({ category: "premium_gifts", q: "jbl", sort: "points_desc", view: "brand" }) })).rejects.toThrow(
      "REDIRECT:/rewards/premium-gifts?q=jbl&sort=points_desc&view=brand",
    );
    ctx.store.prizes.find((p) => p.name === "Coffee gift card")!.giftCardGroup = "food_and_drink";
    const cards = await html({ category: "gift_cards", sort: "points_desc", view: "brand", q: "coffee" });
    expect(cards).toContain('href="/rewards/gift-cards?q=coffee&amp;group=food_and_drink&amp;sort=points_desc&amp;view=brand"');
    expect(cards).toContain('href="/rewards/gift-cards?q=coffee&amp;sort=points_desc&amp;view=brand"');
    expect(cards).toContain('href="/rewards/gift-cards?sort=points_desc&amp;view=brand"');
    const food = await html({ category: "gift_cards", group: "food_and_drink", sort: "points_desc", view: "brand", q: "coffee" });
    expect(food).toContain('href="/rewards/gift-cards?group=food_and_drink&amp;sort=points_desc&amp;view=brand"');
  });

  it("empty states still work with a sort and grouping", async () => {
    const page = await html({ q: "nothing-matches-this", sort: "brand", view: "brand" });
    expect(page).toContain("Nothing matches “nothing-matches-this”");
    expect(page).not.toContain('class="brand-heading"');
  });
});

describe("review round 1 fixes (sort)", () => {
  it("a reward with no price sorts last both ways (Neon F6)", () => {
    const priced = prize("Mug", { pointCost: 100 });
    const empty = prize("Empty card", { type: "gift_card", category: "gift_cards", amountMode: "fixed", denominations: [] });
    expect(names(sortPrizes([empty, priced], "points_asc", 0.1, NOW))).toEqual(["Mug", "Empty card"]);
    expect(names(sortPrizes([empty, priced], "points_desc", 0.1, NOW))).toEqual(["Mug", "Empty card"]);
  });
});
