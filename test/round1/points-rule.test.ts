import { describe, expect, it } from "vitest";
import { activePointCost, isSaleActive, markupText, parseCents, parseMarkup, parseSaleEnd, premiumPoints, toLocalInput, zonedToUtc } from "@/lib/points/premium";
import { prizeOptions } from "@/lib/points/catalogue";
import { STARTER_SHELF, SHELF_SALE_ENDS_AT } from "@/lib/seed/premium-shelf";
import type { Prize } from "@/lib/domain/types";

describe("the premium points rule", () => {
  it("matches every gift on the starter shelf (regular and sale points) at ×1.07 and 10 points = $1", () => {
    expect(STARTER_SHELF).toHaveLength(94);
    for (const item of STARTER_SHELF) {
      expect(premiumPoints(item.regular_cents, 1.07, 0.1), item.name).toBe(item.points);
      // The sale ended on Dec 1: its points are from the price that day.
      if (item.sale_points !== null) expect(premiumPoints(item.seeded?.today_cents ?? item.today_cents, 1.07, 0.1), `${item.name} (sale)`).toBe(item.sale_points);
    }
  });

  it("the brief's examples: YETI Rambler $35 → 375, JBL Charge 6 regular → 1695", () => {
    expect(premiumPoints(3500, 1.07, 0.1)).toBe(375);
    const jbl = STARTER_SHELF.find((i) => i.name === "JBL Charge 6")!;
    expect(premiumPoints(jbl.regular_cents, 1.07, 0.1)).toBe(1695);
  });

  it("rounds up to the next 5 without float drift", () => {
    // 3500 × 1.07 = 3745 cents = 374.5 points → 375; 1.07 isn't exact in binary, the sum is in integers.
    expect(premiumPoints(1000, 1.07, 0.1)).toBe(110); // 107 → 110
    expect(premiumPoints(5000, 1, 0.1)).toBe(500); // exactly 500 stays
    expect(premiumPoints(5001, 1, 0.1)).toBe(505); // 500.1 → 505
    expect(premiumPoints(1, 1.07, 0.1)).toBe(5);
    expect(premiumPoints(4672, 1.07, 0.1)).toBe(500); // 4,999.04 cents = 499.9 points → 500
    expect(premiumPoints(4673, 1.07, 0.1)).toBe(505); // 5,000.11 cents = 500.01 points → 505
    expect(premiumPoints(100_000_000, 3, 0.0001)).toBe(30_000_000_000); // $3M at 10,000 points = $1: still exact
    // Another rate: 20 points = $1.
    expect(premiumPoints(3500, 1.07, 0.05)).toBe(750);
    // Another markup.
    expect(premiumPoints(3500, 1.2, 0.1)).toBe(420);
  });

  it("is null without a cost, a markup or a point value", () => {
    expect(premiumPoints(null, 1.07, 0.1)).toBeNull();
    expect(premiumPoints(0, 1.07, 0.1)).toBeNull();
    expect(premiumPoints(12.5, 1.07, 0.1)).toBeNull();
    expect(premiumPoints(3500, 0, 0.1)).toBeNull();
    expect(premiumPoints(3500, 1.07, 0)).toBeNull();
  });

  it("parses the markup (1 to 3, up to 4 decimals) and says what it means", () => {
    expect(parseMarkup("1.07")).toBe(1.07);
    expect(parseMarkup("1")).toBe(1);
    expect(parseMarkup("3")).toBe(3);
    for (const bad of ["0.9", "3.01", "1.07%", "", "abc", "1.00001", "-1"]) expect(parseMarkup(bad), bad).toBeNull();
    expect(markupText(1.07)).toBe("×1.07 (7% over cost)");
    expect(markupText(1)).toBe("×1.00 (0% over cost)");
    expect(markupText(1.125)).toBe("×1.125 (12.5% over cost)");
  });

  it("parses dollar amounts into cents", () => {
    expect(parseCents("35")).toBe(3500);
    expect(parseCents("$1,299.99")).toBe(129_999);
    expect(parseCents("37.4")).toBe(3740);
    expect(parseCents("0")).toBeNull();
    expect(parseCents("0", { allowZero: true })).toBe(0);
    for (const bad of ["", "1.999", "12,34", "abc", "-5", "1000001"]) expect(parseCents(bad), bad).toBeNull();
  });
});

describe("sales", () => {
  const now = new Date("2026-11-25T10:00:00Z");
  const gift = (over: Partial<Prize>): Pick<Prize, "pointCost" | "salePointCost" | "saleEndsAt"> => ({ pointCost: 1695, salePointCost: 1500, saleEndsAt: null, ...over });

  it("a sale is active with sale points and no end, or an end in the future", () => {
    expect(isSaleActive(gift({}), now)).toBe(true);
    expect(isSaleActive(gift({ saleEndsAt: new Date(now.getTime() + 1) }), now)).toBe(true);
    expect(isSaleActive(gift({ saleEndsAt: now }), now)).toBe(false);
    expect(isSaleActive(gift({ saleEndsAt: new Date(now.getTime() - 1) }), now)).toBe(false);
    expect(isSaleActive(gift({ salePointCost: null }), now)).toBe(false);
    expect(activePointCost(gift({}), now)).toBe(1500);
    expect(activePointCost(gift({ saleEndsAt: new Date(now.getTime() - 1) }), now)).toBe(1695);
  });

  it("the shelf's sale ends 2026-12-01 23:59 in Asia/Hebron (21:59 UTC), so the badges expire on their own", () => {
    expect(SHELF_SALE_ENDS_AT.toISOString()).toBe("2026-12-01T21:59:00.000Z");
    expect(toLocalInput(SHELF_SALE_ENDS_AT, "Asia/Hebron")).toBe("2026-12-01T23:59");
    expect(parseSaleEnd("2026-12-01T23:59", "Asia/Hebron")).toEqual({ ok: true, at: SHELF_SALE_ENDS_AT });
    expect(parseSaleEnd("", "Asia/Hebron")).toEqual({ ok: true, at: null });
    expect(parseSaleEnd("tomorrow", "Asia/Hebron")).toEqual({ ok: false });
    // Summer time in Hebron is UTC+3.
    expect(zonedToUtc(2026, 7, 1, 12, 0, "Asia/Hebron").toISOString()).toBe("2026-07-01T09:00:00.000Z");
  });

  it("the shop option shows the sale points while it's on", () => {
    const prize = { type: "premium_gift", pointCost: 1695, salePointCost: 1500, saleEndsAt: SHELF_SALE_ENDS_AT, stock: null, denominations: [], variants: [] } as unknown as Prize;
    expect(prizeOptions(prize, 0.1, now)[0]).toMatchObject({ kind: "single", pointCost: 1500 });
    expect(prizeOptions(prize, 0.1, new Date("2026-12-02T00:00:00Z"))[0]).toMatchObject({ pointCost: 1695 });
  });
});
