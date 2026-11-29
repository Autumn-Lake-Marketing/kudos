import { describe, expect, it } from "vitest";
import type { Prize } from "@/lib/domain/types";
import { examplePrizes } from "@/lib/seed/fake-points";
import {
  categoryForType,
  filterPrizes,
  findOption,
  giftCardGroups,
  formatDenomination,
  isInStock,
  minCost,
  NO_FILTERS,
  parseShipping,
  parseShopFilters,
  parseTrackingUrl,
  prizeOptions,
  giftCardOrder,
} from "./catalogue";
import { canTransition, NEXT_STATUSES, planTransition, REDEMPTION_STATUSES } from "./redemptions";

const prizes: Prize[] = examplePrizes().map((p) => ({ ...p, createdAt: new Date("2026-11-01T00:00:00Z") }));
const byName = (name: string) => prizes.find((p) => p.name === name)!;

describe("prize options", () => {
  it("gift cards offer their active denominations, each with its own cost", () => {
    const card = byName("Coffee gift card");
    expect(prizeOptions(card).map((o) => [o.label, o.pointCost])).toEqual([
      ["$10", 100],
      ["$25", 250],
      ["$50", 500],
    ]);
    const retired = { ...card, denominations: card.denominations.map((d, i) => ({ ...d, isActive: i !== 0 })) };
    expect(prizeOptions(retired).map((o) => o.label)).toEqual(["$25", "$50"]);
    expect(formatDenomination(1250)).toBe("$12.50");
  });

  it("apparel offers size × color variants with per-variant stock", () => {
    const shirt = byName("Team T-shirt");
    const options = prizeOptions(shirt);
    expect(options).toHaveLength(8);
    expect(options[0]).toMatchObject({ label: "S · Navy", pointCost: 200, stock: 3 });
    expect(options.find((o) => o.label === "XL · Navy")!.stock).toBe(0);
  });

  it("custom and donation prizes are a single option", () => {
    expect(prizeOptions(byName("Team lunch on us"))).toEqual([{ id: null, kind: "single", label: null, pointCost: 300, stock: null }]);
    expect(findOption(byName("Team lunch on us"), null)).toMatchObject({ pointCost: 300 });
    expect(findOption(byName("Team lunch on us"), "anything")).toBeNull();
  });

  it("picks only options that belong to the prize", () => {
    const card = byName("Coffee gift card");
    const shirt = byName("Team T-shirt");
    expect(findOption(card, card.denominations[1]!.id)).toMatchObject({ label: "$25" });
    expect(findOption(card, shirt.variants[0]!.id)).toBeNull();
    expect(findOption(shirt, null)).toBeNull();
  });

  it("knows the cheapest option still in stock, and when something is sold out", () => {
    const shirt = byName("Team T-shirt");
    expect(minCost(byName("Coffee gift card"))).toBe(100);
    expect(isInStock(shirt)).toBe(true);
    const soldOut = { ...shirt, variants: shirt.variants.map((v) => ({ ...v, stock: 0 })) };
    expect(isInStock(soldOut)).toBe(false);
    const limited = { ...byName("Team lunch on us"), stock: 0 };
    expect(isInStock(limited)).toBe(false);
  });

  it("fixes the category for every type except custom", () => {
    expect(categoryForType("gift_card", "experiences")).toBe("gift_cards");
    expect(categoryForType("apparel")).toBe("apparel");
    expect(categoryForType("donation")).toBe("give_back");
    expect(categoryForType("custom", "gift_cards")).toBe("gift_cards");
  });
});

describe("gift card subcategories and the shop order (catalog sync)", () => {
  const card = (name: string, group: string | null, extra: Partial<Prize> = {}): Prize => ({ ...byName("Coffee gift card"), id: `card-${name}`, name, giftCardGroup: group, sortOrder: 50, ...extra });
  const many = [
    card("Zeta Coffee gift card", "food_and_drink", { sortOrder: 1 }),
    card("alpha Shoes gift card", "fashion", { sortOrder: 99 }),
    card("Beta Bistro gift card", "food_and_drink", { sortOrder: 2 }),
    card("Prepaid card", "visa_card"),
    card("Gone card", "fashion", { stockHidden: true }),
    card("Draft card", "fashion", { isPublished: false }),
    ...prizes,
  ];

  it("reads ?group= (a-z, 0-9 and _ only)", () => {
    expect(parseShopFilters({ category: "gift_cards", group: "food_and_drink" }).group).toBe("food_and_drink");
    for (const junk of ["Food", "a b", "x".repeat(61), "../x", ""]) expect(parseShopFilters({ group: junk }).group).toBeNull();
  });

  it("filters gift cards by subcategory; never shows hidden or unpublished cards", () => {
    const food = filterPrizes(many, { ...NO_FILTERS, category: "gift_cards", group: "food_and_drink" });
    expect(food.map((p) => p.name)).toEqual(["Beta Bistro gift card", "Zeta Coffee gift card"]);
    expect(filterPrizes(many, { ...NO_FILTERS, group: "fashion" }).map((p) => p.name)).toEqual(["alpha Shoes gift card"]);
  });

  it("lists the subcategories of visible gift cards, A to Z by label, with counts", () => {
    expect(giftCardGroups(many)).toEqual([
      { id: "fashion", label: "Fashion", count: 1 },
      { id: "food_and_drink", label: "Food and drink", count: 2 },
      { id: "visa_card", label: "Prepaid cards", count: 1 },
    ]);
  });

  it("the Gift cards tab: anything else filed there first, then gift cards A to Z (any case)", () => {
    const custom = { ...byName("Team lunch on us"), id: "custom-card", category: "gift_cards" as const, name: "Lunch voucher", sortOrder: 900 };
    const shown = filterPrizes([...many, custom], { ...NO_FILTERS, category: "gift_cards" });
    expect(shown.map((p) => p.name)).toEqual(["Lunch voucher", "alpha Shoes gift card", "Beta Bistro gift card", "Coffee gift card", "Prepaid card", "Zeta Coffee gift card"]);
    expect(giftCardOrder(card("A", null), card("A", null, { id: "z" }))).toBeLessThan(0);
  });

  it("everywhere else the shop keeps the admins' order (premium gifts stay where admins put them)", () => {
    const premium = { ...byName("Team lunch on us"), id: "premium", type: "premium_gift" as const, category: "premium_gifts" as const, name: "Travel tumbler", sortOrder: 0 };
    const shown = filterPrizes([...many, premium], NO_FILTERS);
    expect(shown[0]!.name).toBe("Travel tumbler");
    expect(shown.map((p) => p.sortOrder)).toEqual([...shown.map((p) => p.sortOrder)].sort((a, b) => a - b));
  });
});

describe("shop filters", () => {
  it("reads filters from the URL and ignores junk", () => {
    expect(parseShopFilters({ category: "apparel", min: "50", max: "300", stock: "1" })).toEqual({
      category: "apparel",
      group: null,
      minPoints: 50,
      maxPoints: 300,
      inStockOnly: true,
      query: null,
      sort: "featured",
      byBrand: false,
    });
    expect(parseShopFilters({ category: "weapons", min: "-1", max: "lots" })).toEqual(NO_FILTERS);
  });

  it("filters by category, cost range (any option) and stock, hiding unpublished and archived prizes", () => {
    expect(filterPrizes(prizes, NO_FILTERS)).toHaveLength(6);
    expect(filterPrizes(prizes, { ...NO_FILTERS, category: "experiences" }).map((p) => p.name)).toEqual([
      "Extra PTO half-day",
      "Team lunch on us",
      "Pick the next team playlist",
    ]);
    // The gift card matches 200–260 through its $25 option.
    expect(filterPrizes(prizes, { ...NO_FILTERS, minPoints: 200, maxPoints: 260 }).map((p) => p.name)).toEqual(["Team T-shirt", "Coffee gift card"]);
    const hidden = prizes.map((p) =>
      p.name === "Team lunch on us" ? { ...p, isArchived: true } : p.name === "Extra PTO half-day" ? { ...p, isPublished: false } : p,
    );
    expect(filterPrizes(hidden, NO_FILTERS).map((p) => p.name)).not.toContain("Team lunch on us");
    expect(filterPrizes(hidden, NO_FILTERS).map((p) => p.name)).not.toContain("Extra PTO half-day");
    const soldOut = prizes.map((p) => (p.type === "apparel" ? { ...p, variants: p.variants.map((v) => ({ ...v, stock: 0 })) } : p));
    expect(filterPrizes(soldOut, { ...NO_FILTERS, inStockOnly: true }).map((p) => p.type)).not.toContain("apparel");
  });
});

describe("checkout input", () => {
  const address = { name: "Ana Example", line1: "1 Example St", line2: "", city: "Sampletown", region: "", postalCode: "00001", country: "Example Country", phone: "+1 555 0100" };

  it("needs name, line 1, city, postal code, country and phone", () => {
    expect(parseShipping(address)).toEqual({ ok: true, address: { ...address, line2: null, region: null } });
    expect(parseShipping({ ...address, city: "  " })).toEqual({ ok: false, message: "City is required for shipping." });
    expect(parseShipping({ ...address, phone: "" })).toMatchObject({ ok: false, message: "Phone is required for shipping." });
    expect(parseShipping({ ...address, phone: "call me" })).toMatchObject({ ok: false });
    expect(parseShipping({ ...address, name: "x".repeat(201) })).toMatchObject({ ok: false, message: "Full name is too long." });
  });

  it("only accepts https tracking links", () => {
    expect(parseTrackingUrl("")).toEqual({ ok: true, url: null });
    expect(parseTrackingUrl(" https://tracking.example.com/abc ")).toEqual({ ok: true, url: "https://tracking.example.com/abc" });
    expect(parseTrackingUrl("http://tracking.example.com/abc")).toMatchObject({ ok: false });
    expect(parseTrackingUrl("javascript:alert(1)")).toMatchObject({ ok: false });
  });
});

describe("redemption status machine", () => {
  it("allows exactly the spec's transitions", () => {
    const allowed = REDEMPTION_STATUSES.flatMap((from) => NEXT_STATUSES[from].map((to) => `${from}→${to}`));
    expect(allowed).toEqual([
      "requested→approved",
      "requested→declined",
      "approved→ordered",
      "approved→declined",
      "ordered→shipped",
      "ordered→delivered",
      "shipped→delivered",
    ]);
    expect(canTransition("requested", "ordered")).toBe(false);
    expect(canTransition("delivered", "requested")).toBe(false);
  });

  it("releases on decline, spends on ordered, and charges nothing else", () => {
    expect(planTransition("requested", "declined")).toEqual({ ok: true, ledger: "release", restock: true });
    expect(planTransition("approved", "declined")).toEqual({ ok: true, ledger: "release", restock: true });
    expect(planTransition("requested", "approved")).toEqual({ ok: true, ledger: null, restock: false });
    expect(planTransition("approved", "ordered")).toEqual({ ok: true, ledger: "spend", restock: false });
    expect(planTransition("ordered", "shipped")).toEqual({ ok: true, ledger: null, restock: false });
    expect(planTransition("shipped", "delivered")).toEqual({ ok: true, ledger: null, restock: false });
  });

  it("refuses to decline after the order is placed, and refuses a second order", () => {
    for (const from of ["ordered", "shipped", "delivered"] as const) {
      expect(planTransition(from, "declined")).toEqual({
        ok: false,
        message: `Cannot decline once the order is placed (it is ${from}); use a manual points adjustment instead`,
      });
    }
    expect(planTransition("ordered", "ordered")).toMatchObject({ ok: false });
    expect(planTransition("declined", "approved")).toMatchObject({ ok: false });
  });
});
