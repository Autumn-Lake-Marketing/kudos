import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Prize } from "@/lib/domain/types";
import { CATEGORIES, NO_FILTERS, parseShopSort, sortPrizes } from "@/lib/points/catalogue";
import {
  ALL_REWARDS_PATH,
  balanceParts,
  balanceText,
  CATEGORY_SLUGS,
  categoryFromSlug,
  categoryPath,
  categoryTiles,
  featuredAndNew,
  FEATURED_PATH,
  itemCount,
  legacyShopHref,
  NEW_FOR_DAYS,
  newPrizeIds,
  STORE_PATHS,
  storeHref,
} from "@/lib/shop/storefront";

// The Rewards store's pure rules: category addresses, old links, what's new and featured, the
// home's category links, the balance line. (The home's brands and filter links: store-landing.test.ts.)

const NOW = new Date("2026-12-15T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    createdAt: daysAgo(90),
    ...fields,
  };
}
const card = (name: string, brand: string | null, added: Date, fields: Partial<Prize> = {}) =>
  prize(name, {
    type: "gift_card",
    category: "gift_cards",
    brand,
    pointCost: null,
    createdAt: added,
    denominations: [{ id: `d-${name}`, prizeId: "x", valueCents: 1000, pointCost: 100, isActive: true, sortOrder: 0, tremendousProductId: null }],
    ...fields,
  });
const names = (list: readonly Prize[]) => list.map((p) => p.name);

describe("category addresses", () => {
  it("every category has a hyphenated slug that reads back; database values, ids and unknown words don't", () => {
    expect(Object.keys(CATEGORY_SLUGS).sort()).toEqual([...CATEGORIES].sort());
    expect(new Set(Object.values(CATEGORY_SLUGS)).size).toBe(CATEGORIES.length);
    for (const c of CATEGORIES) {
      expect(CATEGORY_SLUGS[c]).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(categoryFromSlug(CATEGORY_SLUGS[c])).toBe(c);
      expect(categoryPath(c)).toBe(`/rewards/${CATEGORY_SLUGS[c]}`);
    }
    expect(CATEGORY_SLUGS).toMatchObject({ gift_cards: "gift-cards", premium_gifts: "premium-gifts", give_back: "give-back" });
    for (const word of ["gift_cards", "Gift-Cards", "all", "featured", "history", "", "40000000-0000-4000-8000-000000000001"]) expect(categoryFromSlug(word), word).toBeNull();
    expect(categoryPath(null)).toBe(ALL_REWARDS_PATH);
  });

  it("each store page is its own static folder under /rewards, beside the item page's [id]; none can be read as a prize id", () => {
    const rewards = path.join(import.meta.dirname, "..", "src", "app", "rewards");
    const segments = STORE_PATHS.map((p) => p.replace(/^\/rewards\//, ""));
    expect(segments.sort()).toEqual(["all", "apparel", "experiences", "featured", "gift-cards", "give-back", "premium-gifts"]);
    for (const segment of segments) {
      expect(existsSync(path.join(rewards, segment, "page.tsx")), segment).toBe(true);
      expect(segment).not.toMatch(UUID);
    }
    // The only dynamic folder there is the item page's (so a slug always reaches its own page).
    expect(readdirSync(rewards).filter((d) => d.startsWith("["))).toEqual(["[id]"]);
    expect(FEATURED_PATH).toBe("/rewards/featured");
  });

  it("storeHref() keeps the search, filters, sort and grouping, with the category in the path and the subcategory only on Gift cards", () => {
    const f = { ...NO_FILTERS, query: "coffee mug", minPoints: 50, maxPoints: 300, inStockOnly: true, sort: "points_desc" as const, byBrand: true };
    expect(storeHref({ ...f, category: "premium_gifts" })).toBe("/rewards/premium-gifts?q=coffee+mug&min=50&max=300&stock=1&sort=points_desc&view=brand");
    expect(storeHref({ ...f, category: "gift_cards", group: "food_and_drink" })).toBe("/rewards/gift-cards?q=coffee+mug&group=food_and_drink&min=50&max=300&stock=1&sort=points_desc&view=brand");
    expect(storeHref({ ...f, category: "apparel", group: "food_and_drink" })).toBe("/rewards/apparel?q=coffee+mug&min=50&max=300&stock=1&sort=points_desc&view=brand");
    expect(storeHref(f)).toBe("/rewards/all?q=coffee+mug&min=50&max=300&stock=1&sort=points_desc&view=brand");
    expect(storeHref({ ...NO_FILTERS, category: "give_back" })).toBe("/rewards/give-back");
    expect(storeHref(NO_FILTERS)).toBe("/rewards/all");
    expect(storeHref({ ...f, category: "gift_cards", group: "fashion" }, { group: null, query: null })).toBe("/rewards/gift-cards?min=50&max=300&stock=1&sort=points_desc&view=brand");
  });

  it("old links: a category goes to its page with every choice kept; without one it's the home, which reads the choices itself", () => {
    expect(legacyShopHref({ category: "gift_cards", group: "food_and_drink", q: "tea", min: "10", max: "90", stock: "1", sort: "name", view: "brand" })).toBe(
      "/rewards/gift-cards?q=tea&group=food_and_drink&min=10&max=90&stock=1&sort=name&view=brand",
    );
    expect(legacyShopHref({ category: "premium_gifts" })).toBe("/rewards/premium-gifts");
    expect(legacyShopHref({ category: ["experiences", "apparel"], max: "100" })).toBe("/rewards/experiences?max=100");
    // The home shows these itself; an unknown category or a subcategory without Gift cards is ignored.
    for (const q of [{}, { q: "tumbler yeti" }, { sort: "newest" }, { view: "brand" }, { stock: "1" }, { brand: "JBL" }, { category: "bogus" }, { group: "food_and_drink" }, { q: "   " }]) {
      expect(legacyShopHref(q), JSON.stringify(q)).toBeNull();
    }
  });
});

describe("new and featured", () => {
  it(`a reward is new for ${NEW_FOR_DAYS} days after it was added`, () => {
    const fresh = prize("Fresh", { createdAt: daysAgo(1) });
    const edge = prize("Edge", { createdAt: daysAgo(NEW_FOR_DAYS) });
    const almost = prize("Almost", { createdAt: new Date(daysAgo(NEW_FOR_DAYS).getTime() + 60_000) });
    const old = prize("Old", { createdAt: daysAgo(NEW_FOR_DAYS + 1) });
    const future = prize("Clock skew", { createdAt: new Date(NOW.getTime() + DAY) });
    const broken = prize("No date", { createdAt: new Date("not a date") });
    const ids = newPrizeIds([fresh, edge, almost, old, future, broken], NOW);
    expect([fresh, almost, future].every((p) => ids.has(p.id))).toBe(true);
    expect([edge, old, broken].some((p) => ids.has(p.id))).toBe(false);
  });

  it("a gift card brand is new only while its first card is (any case and spacing); other types go by their own date", () => {
    const oldCoffee = card("Coffee $10", "Example Coffee", daysAgo(200));
    const newCoffee = card("Coffee $25", "  example   COFFEE ", daysAgo(2));
    const books = card("Books", "Example Books", daysAgo(3));
    const books2 = card("Books, any amount", "Example Books", daysAgo(1));
    const noBrand = card("Mystery card", null, daysAgo(4));
    // A premium gift by a brand with an old gift card is still new: the brand rule is for gift cards.
    const mug = prize("Coffee mug", { type: "premium_gift", category: "premium_gifts", brand: "Example Coffee", createdAt: daysAgo(5) });
    const ids = newPrizeIds([oldCoffee, newCoffee, books, books2, noBrand, mug], NOW);
    expect(ids.has(oldCoffee.id)).toBe(false);
    expect(ids.has(newCoffee.id)).toBe(false);
    expect([books, books2, noBrand, mug].every((p) => ids.has(p.id))).toBe(true);
  });

  it("Featured and new: the shop's featured rewards first (admins' order), then the new ones newest first, each once", () => {
    const a = prize("Featured second", { isFeatured: true, sortOrder: 20 });
    const b = prize("Featured first, also new", { isFeatured: true, sortOrder: 10, createdAt: daysAgo(1) });
    const c = prize("New, older", { createdAt: daysAgo(9) });
    const d = prize("New, newest", { createdAt: daysAgo(2) });
    const e = prize("Old, not featured", { createdAt: daysAgo(60) });
    const hidden = [
      prize("Featured draft", { isFeatured: true, isPublished: false }),
      prize("New but archived", { isArchived: true, createdAt: daysAgo(1) }),
      prize("Featured, hidden for stock", { isFeatured: true, stockHidden: true }),
    ];
    const list = featuredAndNew([e, d, c, a, b, ...hidden], NOW);
    expect(names(list)).toEqual(["Featured first, also new", "Featured second", "New, newest", "New, older"]);
    expect(new Set(list.map((p) => p.id)).size).toBe(list.length);
  });

});

describe("category links", () => {
  const shelf = () => [
    card("Example Tea", "Example Tea", daysAgo(100)),
    ...Array.from({ length: 5 }, (_, i) => prize(`Gift ${i}`, { type: "premium_gift", category: "premium_gifts" })),
    prize("Draft lunch", { isPublished: false }),
    card("Hidden card", "Hidden", daysAgo(1), { stockHidden: true }),
  ];

  it("members see the categories with something in them, in the shop's order, counting what the shop shows", () => {
    const tiles = categoryTiles(shelf(), { isAdmin: false });
    expect(tiles.map((t) => [t.label, t.count, t.href])).toEqual([
      ["Gift cards", 1, "/rewards/gift-cards"],
      ["Premium gifts", 5, "/rewards/premium-gifts"],
    ]);
  });

  it("admins see every category, an empty one with a count of 0", () => {
    const tiles = categoryTiles(shelf(), { isAdmin: true });
    expect(tiles.map((t) => [t.category, t.count])).toEqual([
      ["gift_cards", 1],
      ["premium_gifts", 5],
      ["apparel", 0],
      ["experiences", 0],
      ["give_back", 0],
    ]);
  });

  it("counts read naturally", () => {
    expect([0, 1, 2, 1234].map(itemCount)).toEqual(["0 items", "1 item", "2 items", "1,234 items"]);
  });
});

describe("the balance line", () => {
  it('reads "1,250 points · $125.00" at 10 points = $1 (dollarsFor() / formatUsd())', () => {
    expect(balanceText(1250, 0.1)).toBe("1,250 points · $125.00");
    expect(balanceParts(1250, 0.1)).toEqual({ points: "1,250 points", dollars: "$125.00" });
    expect(balanceText(3, 0.1)).toBe("3 points · $0.30");
    expect(balanceText(1, 0.1)).toBe("1 point · $0.10");
    expect(balanceText(0, 0.1)).toBe("0 points · $0.00");
  });

  it("without a point value it's just the points", () => {
    expect(balanceText(1250, 0)).toBe("1,250 points");
    expect(balanceParts(1250, 0)).toEqual({ points: "1,250 points", dollars: null });
  });
});

describe('the "Newest first" sort', () => {
  it("is ?sort=newest: the last added first, ties by name; the other sorts are unchanged", () => {
    expect(parseShopSort("newest")).toBe("newest");
    const a = prize("Alpha", { createdAt: daysAgo(5) });
    const b = prize("Bravo", { createdAt: daysAgo(1) });
    const c = prize("Charlie", { createdAt: daysAgo(1) });
    const d = prize("Delta", { createdAt: daysAgo(30) });
    expect(names(sortPrizes([a, d, c, b], "newest", 0.1, NOW))).toEqual(["Bravo", "Charlie", "Alpha", "Delta"]);
    expect(names(sortPrizes([a, d, c, b], "name", 0.1, NOW))).toEqual(["Alpha", "Bravo", "Charlie", "Delta"]);
  });
});
