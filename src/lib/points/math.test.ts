import { describe, expect, it } from "vitest";
import type { LedgerEntry, LedgerKind, RedemptionStatus } from "@/lib/domain/types";
import {
  allowanceSummary,
  allowanceUsed,
  balanceOf,
  checkGive,
  checkRedeem,
  daysUntilReset,
  dollarsFor,
  formatUsd,
  leaderboard,
  monthWindow,
  parsePointOptions,
  previousMonth,
  spendEstimate,
  totalOf,
} from "./math";
import { planTransition } from "./redemptions";

const TZ = "Asia/Hebron";
let seq = 0;

function entry(kind: LedgerKind, personId: string, amount: number, at: string, extra: Partial<LedgerEntry> = {}): LedgerEntry {
  seq += 1;
  return {
    id: `e${seq}`,
    kind,
    personId,
    amount,
    giverId: null,
    kudosId: null,
    redemptionId: null,
    reason: null,
    createdBy: null,
    createdAt: new Date(at),
    ...extra,
  };
}
const give = (giverId: string, to: string, amount: number, at: string) => entry("give", to, amount, at, { giverId, kudosId: `k${seq}` });

const config = { pointsEnabled: true, pointOptions: [0, 10, 25, 50] };

describe("monthWindow", () => {
  it("spans local midnight on the 1st to local midnight on the next 1st", () => {
    const w = monthWindow(new Date("2026-11-10T12:00:00Z"), TZ);
    expect(w.key).toBe("2026-11");
    // Hebron is UTC+2 in November.
    expect(w.start.toISOString()).toBe("2026-10-31T22:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(w.nextStartDate).toEqual({ year: 2026, month: 12, day: 1 });
  });

  it("uses the local date, not UTC, at the edges", () => {
    // 23:30 UTC on Oct 31 is already 01:30 on Nov 1 in Hebron…
    expect(monthWindow(new Date("2026-10-31T23:30:00Z"), TZ).key).toBe("2026-11");
    // …but still October in UTC and in New York.
    expect(monthWindow(new Date("2026-10-31T23:30:00Z"), "UTC").key).toBe("2026-10");
    expect(monthWindow(new Date("2026-11-01T03:30:00Z"), "America/New_York").key).toBe("2026-10");
  });

  it("rolls over the year in December", () => {
    const w = monthWindow(new Date("2026-12-31T21:59:59Z"), TZ);
    expect(w.key).toBe("2026-12");
    expect(w.nextStartDate).toEqual({ year: 2027, month: 1, day: 1 });
    expect(monthWindow(new Date("2026-12-31T22:00:00Z"), TZ).key).toBe("2027-01");
  });

  it("handles a month whose length changes with DST (Hebron springs forward in March)", () => {
    const w = monthWindow(new Date("2026-03-15T12:00:00Z"), TZ);
    const hours = (w.end.getTime() - w.start.getTime()) / 3_600_000;
    expect(hours).toBe(31 * 24 - 1);
    expect(previousMonth(w).key).toBe("2026-02");
  });

  it("counts days until the reset", () => {
    expect(daysUntilReset(new Date("2026-11-30T12:00:00Z"), TZ)).toBe(1);
    expect(daysUntilReset(new Date("2026-11-01T12:00:00Z"), TZ)).toBe(30);
  });
});

describe("allowance", () => {
  it("an empty ledger means the full allowance and a zero balance", () => {
    expect(allowanceSummary([], "gil", 100, new Date("2026-11-10T12:00:00Z"), TZ)).toMatchObject({ allowance: 100, used: 0, remaining: 100 });
    expect(balanceOf([], "gil")).toEqual({ earned: 0, held: 0, spent: 0, available: 0 });
    expect(leaderboard([])).toEqual([]);
    expect(spendEstimate([], monthWindow(new Date(), TZ), 0.1)).toEqual({ points: 0, dollars: 0 });
  });

  it("resets on the 1st of the month in the app timezone, with no rollover", () => {
    const ledger = [
      // October: Gil used only 25 of 100. The 75 left does not carry over.
      give("gil", "ana", 25, "2026-10-15T10:00:00Z"),
      // 23:59 local on Oct 31 (21:59 UTC) is still October in Hebron.
      give("gil", "ana", 50, "2026-10-31T21:59:00Z"),
      // 00:01 local on Nov 1 (22:01 UTC on Oct 31) is November.
      give("gil", "ana", 10, "2026-10-31T22:01:00Z"),
    ];
    const october = allowanceSummary(ledger, "gil", 100, new Date("2026-10-31T21:59:30Z"), TZ);
    expect(october).toMatchObject({ used: 75, remaining: 25 });
    const november = allowanceSummary(ledger, "gil", 100, new Date("2026-11-10T12:00:00Z"), TZ);
    expect(november).toMatchObject({ used: 10, remaining: 90, resetsOn: { year: 2026, month: 12, day: 1 } });
  });

  it("only counts what the person gave, not what they received", () => {
    const ledger = [give("ana", "gil", 50, "2026-11-02T10:00:00Z"), give("gil", "ana", 10, "2026-11-02T10:00:00Z")];
    expect(allowanceUsed(ledger, "gil", monthWindow(new Date("2026-11-10T12:00:00Z"), TZ))).toBe(10);
  });

  it("never reports a negative remaining allowance if an admin lowers it mid-month", () => {
    const ledger = [give("gil", "ana", 50, "2026-11-02T10:00:00Z"), give("gil", "bo", 50, "2026-11-03T10:00:00Z")];
    expect(allowanceSummary(ledger, "gil", 60, new Date("2026-11-10T12:00:00Z"), TZ)).toMatchObject({ used: 100, remaining: 0 });
  });
});

describe("checkGive", () => {
  const recipients = (...amounts: number[]) => amounts.map((amount, i) => ({ personId: `p${i}`, amount }));

  it("accepts plain kudos (0 points), even with points off", () => {
    expect(checkGive({ giverId: "gil", recipients: recipients(0, 0), config, remaining: 0 })).toEqual({ ok: true, total: 0 });
    expect(checkGive({ giverId: "gil", recipients: recipients(0), config: { ...config, pointsEnabled: false }, remaining: 0 })).toEqual({
      ok: true,
      total: 0,
    });
  });

  it("adds up different amounts per recipient", () => {
    expect(checkGive({ giverId: "gil", recipients: recipients(25, 10, 0), config, remaining: 100 })).toEqual({ ok: true, total: 35 });
  });

  it("refuses to exceed the remaining allowance (no overspend)", () => {
    const check = checkGive({ giverId: "gil", recipients: recipients(50, 25), config, remaining: 60 });
    expect(check).toMatchObject({ ok: false, problem: "over_allowance" });
    expect(!check.ok && check.message).toBe("That's 75 points, but you have 60 points left to give this month.");
    expect(checkGive({ giverId: "gil", recipients: recipients(50, 10), config, remaining: 60 })).toEqual({ ok: true, total: 60 });
  });

  it("refuses points (and kudos) to yourself", () => {
    expect(checkGive({ giverId: "p0", recipients: recipients(0), config, remaining: 100 })).toMatchObject({ ok: false, problem: "self" });
    expect(checkGive({ giverId: "p1", recipients: recipients(10, 10), config, remaining: 100 })).toMatchObject({ ok: false, problem: "self" });
  });

  it("refuses amounts that aren't one of the options", () => {
    const check = checkGive({ giverId: "gil", recipients: recipients(30), config, remaining: 100 });
    expect(check).toMatchObject({ ok: false, problem: "not_an_option" });
    expect(!check.ok && check.message).toBe("Points can be 10, 25 or 50 per person.");
    expect(checkGive({ giverId: "gil", recipients: recipients(-10), config, remaining: 100 })).toMatchObject({ problem: "not_an_option" });
    expect(checkGive({ giverId: "gil", recipients: recipients(2.5), config, remaining: 100 })).toMatchObject({ problem: "not_an_option" });
  });

  it("rejects attached points when points are off", () => {
    expect(checkGive({ giverId: "gil", recipients: recipients(10), config: { ...config, pointsEnabled: false }, remaining: 100 })).toMatchObject({
      ok: false,
      problem: "points_off",
    });
  });
});

describe("balances: earned vs held vs available", () => {
  /** Plays a redemption through the status machine, adding ledger entries like the database does. */
  function playRedemption(ledger: LedgerEntry[], personId: string, points: number, path: RedemptionStatus[]) {
    const id = `r${seq}`;
    ledger.push(entry("hold", personId, points, "2026-11-05T10:00:00Z", { redemptionId: id }));
    let status: RedemptionStatus = "requested";
    for (const to of path) {
      const plan = planTransition(status, to);
      if (!plan.ok) throw new Error(plan.message);
      if (plan.ledger) ledger.push(entry(plan.ledger, personId, points, "2026-11-06T10:00:00Z", { redemptionId: id }));
      status = to;
    }
    return status;
  }

  const earned = () => [give("gil", "ana", 50, "2026-10-02T10:00:00Z"), give("bo", "ana", 50, "2026-11-01T10:00:00Z"), entry("adjust", "ana", 100, "2026-11-01T11:00:00Z", { reason: "Welcome" })];

  it("earned points never expire across months", () => {
    expect(balanceOf(earned(), "ana")).toEqual({ earned: 200, held: 0, spent: 0, available: 200 });
  });

  it("a request holds points; approval keeps the hold", () => {
    const ledger = earned();
    playRedemption(ledger, "ana", 150, ["approved"]);
    expect(balanceOf(ledger, "ana")).toEqual({ earned: 200, held: 150, spent: 0, available: 50 });
  });

  it("declining returns the held points", () => {
    const ledger = earned();
    playRedemption(ledger, "ana", 150, ["approved", "declined"]);
    expect(balanceOf(ledger, "ana")).toEqual({ earned: 200, held: 0, spent: 0, available: 200 });
  });

  it("ordered turns the hold into a spend without charging twice; shipped and delivered add nothing", () => {
    const ledger = earned();
    playRedemption(ledger, "ana", 150, ["approved", "ordered"]);
    expect(balanceOf(ledger, "ana")).toEqual({ earned: 200, held: 0, spent: 150, available: 50 });
    const before = ledger.length;
    playRedemption(ledger, "ana", 50, ["approved", "ordered", "shipped", "delivered"]);
    expect(ledger.length - before).toBe(2);
    expect(balanceOf(ledger, "ana")).toEqual({ earned: 200, held: 0, spent: 200, available: 0 });
  });

  it("refuses to overspend the available balance", () => {
    const ledger = earned();
    playRedemption(ledger, "ana", 150, []);
    const { available } = balanceOf(ledger, "ana");
    expect(checkRedeem({ pointsEnabled: true, available, cost: 100 })).toEqual({
      ok: false,
      message: "You need 100 points but have 50 points available.",
    });
    expect(checkRedeem({ pointsEnabled: true, available, cost: 50 })).toEqual({ ok: true });
    expect(checkRedeem({ pointsEnabled: false, available: 1000, cost: 50 })).toMatchObject({ ok: false, message: expect.stringMatching(/turned off/) });
  });

  it("admin adjustments can go either way", () => {
    const ledger = [...earned(), entry("adjust", "ana", -30, "2026-11-07T10:00:00Z", { reason: "Duplicate kudos" })];
    expect(balanceOf(ledger, "ana").available).toBe(170);
  });
});

describe("budget, totals and leaderboard", () => {
  const nov = monthWindow(new Date("2026-11-10T12:00:00Z"), TZ);
  const ledger = [
    give("gil", "ana", 50, "2026-11-02T10:00:00Z"),
    give("bo", "ana", 25, "2026-11-03T10:00:00Z"),
    give("gil", "cy", 50, "2026-11-04T10:00:00Z"),
    give("ana", "cy", 10, "2026-10-04T10:00:00Z"),
    entry("adjust", "dee", 500, "2026-11-04T10:00:00Z", { reason: "Bonus" }),
    entry("hold", "ana", 250, "2026-11-05T10:00:00Z", { redemptionId: "r1" }),
    entry("spend", "ana", 250, "2026-11-06T10:00:00Z", { redemptionId: "r1" }),
    entry("hold", "cy", 100, "2026-10-05T10:00:00Z", { redemptionId: "r2" }),
    entry("spend", "cy", 100, "2026-10-28T10:00:00Z", { redemptionId: "r2" }),
  ];

  it("estimates this month's spend from final spends × the rate", () => {
    expect(spendEstimate(ledger, nov, 0.1)).toEqual({ points: 250, dollars: 25 });
    expect(spendEstimate(ledger, nov, 0.05)).toEqual({ points: 250, dollars: 12.5 });
    expect(dollarsFor(333, 0.1)).toBe(33.3);
    expect(formatUsd(1234.5)).toBe("$1,234.50");
  });

  it("totals points given and redeemed in a window", () => {
    expect(totalOf(ledger, "give", nov)).toBe(125);
    expect(totalOf(ledger, "give")).toBe(135);
    expect(totalOf(ledger, "spend", nov)).toBe(250);
  });

  it("ranks points earned from teammates (not adjustments), this month or all time", () => {
    expect(leaderboard(ledger, nov)).toEqual([
      { personId: "ana", earned: 75, givers: 2 },
      { personId: "cy", earned: 50, givers: 1 },
    ]);
    expect(leaderboard(ledger).map((r) => [r.personId, r.earned])).toEqual([
      ["ana", 75],
      ["cy", 60],
    ]);
    expect(leaderboard(ledger, undefined, 1)).toHaveLength(1);
  });
});

describe("parsePointOptions", () => {
  it("parses, sorts, de-duplicates and always includes 0", () => {
    expect(parsePointOptions("50, 10, +25, 10")).toEqual({ ok: true, options: [0, 10, 25, 50] });
    expect(parsePointOptions("5 15")).toEqual({ ok: true, options: [0, 5, 15] });
  });

  it("rejects junk, too many or too large amounts", () => {
    expect(parsePointOptions("")).toMatchObject({ ok: false });
    expect(parsePointOptions("10, ten")).toMatchObject({ ok: false, message: expect.stringContaining("ten") });
    expect(parsePointOptions("1 2 3 4 5 6 7 8")).toMatchObject({ ok: false });
    expect(parsePointOptions("1000000")).toMatchObject({ ok: false });
    expect(parsePointOptions("-5")).toMatchObject({ ok: false });
  });
});
