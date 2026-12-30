import { describe, expect, it } from "vitest";
import { amountInputValue, amountOverBalance, maxClaim, maxClaimHint, pointsForAmount, shortOfMinText } from "./amounts";

const card = (minCents: number, maxCents: number) => ({ minCents, maxCents });

describe("maxClaim(): the most an any-amount card can be claimed for", () => {
  it("Avi's case: 275 points at $0.10 on a $5–$500 card is $27.50", () => {
    const claim = maxClaim(card(500, 50000), 275, 0.1);
    expect(claim).toEqual({ ok: true, maxCents: 2750 });
    expect(maxClaimHint(card(500, 50000), { maxCents: 2750 })).toBe("You can claim up to $27.50 (card range $5–$500).");
    expect(amountInputValue(2750)).toBe("27.50");
  });

  it("rounds the price up, so the max is the largest amount whose price fits (cents, odd rates)", () => {
    // $0.07 a point: 100 points buy up to $7.00 (700¢ = 100 pts); $7.01 would be 101.
    expect(maxClaim(card(100, 10000), 100, 0.07)).toEqual({ ok: true, maxCents: 700 });
    expect(pointsForAmount(700, 0.07)).toBe(100);
    expect(pointsForAmount(701, 0.07)).toBe(101);
    // $0.30 a point: 7 points = $2.10.
    expect(maxClaim(card(1, 10000), 7, 0.3)).toEqual({ ok: true, maxCents: 210 });
    // $0.025 a point (sub-cent rate): 101 points = $2.525 → $2.52 (whole cents only).
    expect(maxClaim(card(1, 10000), 101, 0.025)).toEqual({ ok: true, maxCents: 252 });
    for (const [points, rate] of [
      [275, 0.1],
      [101, 0.025],
      [999, 0.07],
      [12345, 0.3],
      [1, 0.01],
    ] as const) {
      const claim = maxClaim(card(1, 100_000_000), points, rate);
      if (!claim?.ok) throw new Error("expected a max");
      expect(pointsForAmount(claim.maxCents, rate), `${points}@${rate}`).toBeLessThanOrEqual(points);
      expect(pointsForAmount(claim.maxCents + 1, rate), `${points}@${rate}`).toBeGreaterThan(points);
    }
  });

  it("the card's max wins when the balance covers more", () => {
    expect(maxClaim(card(500, 10000), 5000, 0.1)).toEqual({ ok: true, maxCents: 10000 });
    expect(amountInputValue(10000)).toBe("100");
  });

  it("a balance below the card's minimum says how many more points", () => {
    expect(maxClaim(card(500, 10000), 30, 0.1)).toEqual({ ok: false, pointsNeeded: 20 });
    expect(maxClaim(card(500, 10000), 0, 0.1)).toEqual({ ok: false, pointsNeeded: 50 });
    expect(maxClaim(card(500, 10000), -40, 0.1)).toEqual({ ok: false, pointsNeeded: 50 });
    expect(maxClaim(card(500, 10000), 49, 0.1)).toEqual({ ok: false, pointsNeeded: 1 });
    expect(maxClaim(card(500, 10000), 50, 0.1)).toEqual({ ok: true, maxCents: 500 });
    expect(shortOfMinText(20)).toBe("You need 20 more points for this card.");
    expect(shortOfMinText(1)).toBe("You need 1 more point for this card.");
    expect(shortOfMinText(1500)).toBe("You need 1,500 more points for this card.");
  });

  it("no point value set: nothing to work out", () => {
    expect(maxClaim(card(500, 10000), 275, 0)).toBeNull();
    expect(amountOverBalance(card(500, 10000), 2000, 275, 0)).toBeNull();
  });

  it("amountOverBalance() names the max over it, the points short below the minimum, and nothing at or under it", () => {
    expect(amountOverBalance(card(500, 50000), 10000, 275, 0.1)).toBe("You can claim up to $27.50.");
    expect(amountOverBalance(card(500, 50000), 2751, 275, 0.1)).toBe("You can claim up to $27.50.");
    expect(amountOverBalance(card(500, 50000), 2750, 275, 0.1)).toBeNull();
    expect(amountOverBalance(card(500, 50000), 500, 30, 0.1)).toBe("You need 20 more points for this card.");
  });
});
