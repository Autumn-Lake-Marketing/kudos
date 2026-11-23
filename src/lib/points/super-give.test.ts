import { describe, expect, it } from "vitest";
import { centsForPoints, maxClaim, moneyText, rateText } from "./amounts";
import { checkGive, isPresetAmount, MAX_POINTS_PER_PERSON, OVER_MAX_POINTS_TEXT, parseTypedPoints, WHOLE_POINTS_TEXT } from "./math";
import { giftCardValueText } from "@/lib/slack/views";

describe("a typed points amount (super admins)", () => {
  it("empty is none; whole numbers from 1 to 100,000 are amounts", () => {
    expect(parseTypedPoints(null)).toEqual({ ok: true, amount: null });
    expect(parseTypedPoints("   ")).toEqual({ ok: true, amount: null });
    expect(parseTypedPoints("37")).toEqual({ ok: true, amount: 37 });
    expect(parseTypedPoints(" 1500 ")).toEqual({ ok: true, amount: 1500 });
    expect(parseTypedPoints("007")).toEqual({ ok: true, amount: 7 });
    expect(parseTypedPoints(String(MAX_POINTS_PER_PERSON))).toEqual({ ok: true, amount: 100_000 });
  });

  it("0, negative, decimals and text are refused; over the limit names the limit", () => {
    for (const bad of ["0", "000", "-5", "1.5", "2e3", "abc", "+5", "1,000"]) expect(parseTypedPoints(bad), bad).toEqual({ ok: false, message: WHOLE_POINTS_TEXT });
    for (const big of ["100001", "999999999999999999999"]) expect(parseTypedPoints(big), big).toEqual({ ok: false, message: OVER_MAX_POINTS_TEXT });
    expect(OVER_MAX_POINTS_TEXT).toBe("You can give up to 100,000 points per person.");
  });

  it("checkGive: any amount up to the limit only when unlimited (a super admin); presets only for everyone else", () => {
    const config = { pointsEnabled: true, pointOptions: [0, 10, 25, 50] };
    const give = (amount: number, unlimited: boolean) =>
      checkGive({ giverId: "g", recipients: [{ personId: "a", amount }], config, remaining: 1000, unlimited });
    expect(give(37, true)).toEqual({ ok: true, total: 37 });
    expect(give(37, false)).toEqual({ ok: false, problem: "not_an_option", message: "Points can be 10, 25 or 50 per person." });
    expect(give(25, false)).toEqual({ ok: true, total: 25 });
    expect(give(100_001, true)).toEqual({ ok: false, problem: "not_an_option", message: OVER_MAX_POINTS_TEXT });
    expect(give(1.5, true)).toMatchObject({ ok: false, message: WHOLE_POINTS_TEXT });
    expect(isPresetAmount(0, [10])).toBe(true);
    expect(isPresetAmount(11, [10])).toBe(false);
  });
});

describe("what points are worth in gift cards", () => {
  it("integer cents, rounded down like maxClaim()", () => {
    expect(centsForPoints(50, 0.1)).toBe(500);
    expect(centsForPoints(37, 0.025)).toBe(92); // $0.925 → $0.92
    expect(centsForPoints(3, 0.0333)).toBe(9); // $0.0999 → $0.09
    expect(centsForPoints(100_000 * 10, 1)).toBe(100_000_000);
    expect(centsForPoints(50, 0)).toBeNull();
    // The same conversion maxClaim() uses: 275 points at $0.10 is $27.50.
    expect(maxClaim({ minCents: 500, maxCents: 50_000 }, 275, 0.1)).toEqual({ ok: true, maxCents: centsForPoints(275, 0.1) });
  });

  it("formats dollars and the rate", () => {
    expect(moneyText(500)).toBe("$5.00");
    expect(moneyText(150_000)).toBe("$1,500.00");
    expect(moneyText(100_000_000)).toBe("$1,000,000.00");
    expect(rateText(0.1)).toBe("$0.10");
    expect(rateText(0.025)).toBe("$0.025");
    expect(rateText(1)).toBe("$1.00");
  });

  it("the line: one person, several people, odd point values, nothing chosen, no point value", () => {
    expect(giftCardValueText(50, 1, 0.1)).toBe("1 person × 50 points = 50 points = $5.00 in gift cards (each point is $0.10).");
    expect(giftCardValueText(50, 0, 0.1)).toBe("50 points = $5.00 in gift cards (each point is $0.10).");
    expect(giftCardValueText(50, 3, 0.1)).toBe("3 people × 50 points = 150 points = $15.00 in gift cards (each point is $0.10).");
    expect(giftCardValueText(37, 2, 0.025)).toBe("2 people × 37 points = 74 points = $1.85 in gift cards (each point is $0.025).");
    expect(giftCardValueText(1, 1, 0.0333)).toBe("1 person × 1 point = 1 point = $0.03 in gift cards (each point is $0.0333).");
    expect(giftCardValueText(1500, 10, 1)).toBe("10 people × 1,500 points = 15,000 points = $15,000.00 in gift cards (each point is $1.00).");
    expect(giftCardValueText(0, 3, 0.1)).toBe("Each point is $0.10 in gift cards.");
    expect(giftCardValueText(null, 3, 0.1)).toBe("Each point is $0.10 in gift cards.");
    expect(giftCardValueText(50, 3, 0)).toBeNull();
    expect(giftCardValueText(null, 3, 0)).toBeNull();
  });
});
