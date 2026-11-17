import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import type { LedgerEntry, Person, Settings } from "@/lib/domain/types";
import { allowanceWindow, effectiveGiving, periodDates, periodPhrase, type GivingDefaults } from "./giving";
import { allowanceSummary, checkGive, GIVING_OFF_MESSAGE, monthWindow } from "./math";
import { givingAllowance, givingFor, pointsSnapshot } from "./service";

const TZ = "Asia/Hebron";
const at = (iso: string) => new Date(iso);
const iso = (d: Date | null) => d?.toISOString() ?? null;

const DEFAULTS: GivingDefaults = { givingEnabledDefault: true, monthlyAllowance: 100, allowancePeriod: "monthly", allowanceResetAt: null };

let seq = 0;
function give(giverId: string, personId: string, amount: number, when: string): LedgerEntry {
  seq += 1;
  return { id: `l${seq}`, kind: "give", personId, amount, giverId, kudosId: `k${seq}`, redemptionId: null, reason: null, createdBy: null, createdAt: at(when) };
}

describe("effective giving: the person's own value, or the company default", () => {
  it("no row means every default", () => {
    expect(effectiveGiving(DEFAULTS, null)).toEqual({
      canGive: true,
      unlimited: false,
      role: "member",
      adminsOnly: false,
      allowance: 100,
      period: "monthly",
      resetAt: null,
      own: { canGive: false, allowance: false, period: false },
    });
  });

  it("a person's values win; null fields fall back to the default", () => {
    const g = effectiveGiving(
      { ...DEFAULTS, givingEnabledDefault: false },
      { personId: "p", canGive: true, allowance: null, resetPeriod: "weekly", manualResetAt: null },
    );
    expect(g).toMatchObject({ canGive: true, allowance: 100, period: "weekly", own: { canGive: true, allowance: false, period: true } });
    expect(effectiveGiving({ ...DEFAULTS, givingEnabledDefault: false }, { personId: "p", canGive: null, allowance: 5, resetPeriod: null, manualResetAt: null })).toMatchObject({
      canGive: false,
      allowance: 5,
      period: "monthly",
    });
  });

  it("an allowance of 0 is a real value, not 'use the default'", () => {
    expect(effectiveGiving(DEFAULTS, { personId: "p", canGive: true, allowance: 0, resetPeriod: null, manualResetAt: null }).allowance).toBe(0);
  });

  it("the latest reset wins, whether it's the person's or everyone's", () => {
    const person = at("2026-11-05T10:00:00Z");
    const company = at("2026-11-08T10:00:00Z");
    const row = { personId: "p", canGive: null, allowance: null, resetPeriod: null, manualResetAt: person };
    expect(effectiveGiving({ ...DEFAULTS, allowanceResetAt: company }, row).resetAt).toEqual(company);
    expect(effectiveGiving({ ...DEFAULTS, allowanceResetAt: at("2026-11-01T10:00:00Z") }, row).resetAt).toEqual(person);
    expect(effectiveGiving({ ...DEFAULTS, allowanceResetAt: company }, null).resetAt).toEqual(company);
  });
});

describe("allowance windows, in the company time zone", () => {
  it("weekly runs Sunday to Saturday (local midnight Sunday)", () => {
    // Wed Nov 11 2026, midday in Hebron (UTC+2).
    const w = allowanceWindow(at("2026-11-11T10:00:00Z"), TZ, "weekly");
    expect(iso(w.start)).toBe("2026-11-07T22:00:00.000Z"); // Sun Nov 8, 00:00 local
    expect(iso(w.end)).toBe("2026-11-14T22:00:00.000Z"); // Sun Nov 15
    expect(w.resetsOn).toEqual({ year: 2026, month: 11, day: 15 });
    // 23:30 UTC on Saturday is already Sunday in Hebron: a new week.
    expect(iso(allowanceWindow(at("2026-11-14T22:30:00Z"), TZ, "weekly").start)).toBe("2026-11-14T22:00:00.000Z");
    expect(iso(allowanceWindow(at("2026-11-14T22:30:00Z"), "UTC", "weekly").start)).toBe("2026-11-08T00:00:00.000Z");
  });

  it("biweekly is two-week blocks counted from Sunday 2026-01-04", () => {
    expect(periodDates(at("2026-01-04T10:00:00Z"), TZ, "biweekly")).toEqual({ startDate: { year: 2026, month: 1, day: 4 }, nextStartDate: { year: 2026, month: 1, day: 18 } });
    expect(periodDates(at("2026-01-17T10:00:00Z"), TZ, "biweekly").startDate).toEqual({ year: 2026, month: 1, day: 4 });
    expect(periodDates(at("2026-01-18T10:00:00Z"), TZ, "biweekly").startDate).toEqual({ year: 2026, month: 1, day: 18 });
    // Nov 11 2026 is 311 days after the epoch: 22 blocks + 3 days, so the block began Sun Nov 8.
    expect(periodDates(at("2026-11-11T10:00:00Z"), TZ, "biweekly")).toEqual({ startDate: { year: 2026, month: 11, day: 8 }, nextStartDate: { year: 2026, month: 11, day: 22 } });
    // Before the epoch too (the blocks run backwards from it).
    expect(periodDates(at("2026-01-03T10:00:00Z"), TZ, "biweekly").startDate).toEqual({ year: 2025, month: 12, day: 21 });
    // Every block starts on a Sunday and lasts 14 days.
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 5 * 86_400_000) {
      const { startDate, nextStartDate } = periodDates(new Date(t), TZ, "biweekly");
      expect(new Date(Date.UTC(startDate!.year, startDate!.month - 1, startDate!.day)).getUTCDay()).toBe(0);
      expect(Date.UTC(nextStartDate!.year, nextStartDate!.month - 1, nextStartDate!.day) - Date.UTC(startDate!.year, startDate!.month - 1, startDate!.day)).toBe(14 * 86_400_000);
    }
  });

  it("monthly is the same window as before (the 1st of the month)", () => {
    for (const when of ["2026-11-10T12:00:00Z", "2026-10-31T22:30:00Z", "2026-12-31T21:59:59Z", "2026-03-15T12:00:00Z"]) {
      const m = monthWindow(at(when), TZ);
      expect(allowanceWindow(at(when), TZ, "monthly")).toEqual({ period: "monthly", start: m.start, end: m.end, resetsOn: m.nextStartDate });
    }
  });

  it("quarterly is calendar quarters, with the year rolling over after Q4", () => {
    expect(periodDates(at("2026-11-11T10:00:00Z"), TZ, "quarterly")).toEqual({ startDate: { year: 2026, month: 10, day: 1 }, nextStartDate: { year: 2027, month: 1, day: 1 } });
    expect(periodDates(at("2026-02-28T10:00:00Z"), TZ, "quarterly")).toEqual({ startDate: { year: 2026, month: 1, day: 1 }, nextStartDate: { year: 2026, month: 4, day: 1 } });
    expect(periodDates(at("2026-06-30T10:00:00Z"), TZ, "quarterly").nextStartDate).toEqual({ year: 2026, month: 7, day: 1 });
    // 22:30 UTC on Mar 31 is already Apr 1 in Hebron (UTC+3 in summer).
    expect(periodDates(at("2026-03-31T22:30:00Z"), TZ, "quarterly").startDate).toEqual({ year: 2026, month: 4, day: 1 });
    expect(periodDates(at("2026-03-31T22:30:00Z"), "UTC", "quarterly").startDate).toEqual({ year: 2026, month: 1, day: 1 });
  });

  it("manual has no start or end of its own", () => {
    expect(allowanceWindow(at("2026-11-11T10:00:00Z"), TZ, "manual")).toEqual({ period: "manual", start: null, end: null, resetsOn: null });
  });

  it("a later reset starts the window early; an older one changes nothing", () => {
    const now = at("2026-11-11T10:00:00Z");
    const reset = at("2026-11-10T09:00:00Z");
    expect(allowanceWindow(now, TZ, "monthly", reset)).toMatchObject({ start: reset, resetsOn: { year: 2026, month: 12, day: 1 } });
    expect(allowanceWindow(now, TZ, "weekly", at("2026-11-01T00:00:00Z")).start).toEqual(at("2026-11-07T22:00:00.000Z"));
    expect(allowanceWindow(now, TZ, "manual", reset)).toMatchObject({ start: reset, end: null, resetsOn: null });
  });

  it("says when it is in words", () => {
    expect(["weekly", "biweekly", "monthly", "quarterly", "manual"].map((p) => periodPhrase(p as never))).toEqual([
      "this week",
      "this two-week period",
      "this month",
      "this quarter",
      "since the last reset",
    ]);
  });
});

describe("allowance used and left, by period (no rollover)", () => {
  const now = "2026-11-11T10:00:00Z";

  it("weekly: only this week's gives count; last week's unused points are gone", () => {
    const ledger = [give("gil", "ana", 10, "2026-11-07T21:59:00Z"), give("gil", "ana", 15, "2026-11-08T08:00:00Z")];
    const g = effectiveGiving(DEFAULTS, { personId: "gil", canGive: true, allowance: 30, resetPeriod: "weekly", manualResetAt: null });
    expect(allowanceSummary(ledger, "gil", g, at(now), TZ)).toEqual({ allowance: 30, used: 15, remaining: 15, period: "weekly", resetsOn: { year: 2026, month: 11, day: 15 } });
  });

  it("quarterly: everything since Oct 1 counts", () => {
    const ledger = [give("gil", "ana", 40, "2026-09-30T20:00:00Z"), give("gil", "ana", 25, "2026-10-02T08:00:00Z"), give("gil", "bo", 25, "2026-11-02T08:00:00Z")];
    const g = effectiveGiving({ ...DEFAULTS, allowancePeriod: "quarterly", monthlyAllowance: 300 }, null);
    expect(allowanceSummary(ledger, "gil", g, at(now), TZ)).toMatchObject({ allowance: 300, used: 50, remaining: 250, resetsOn: { year: 2027, month: 1, day: 1 } });
  });

  it("manual: every give counts until an admin resets it, then it starts over", () => {
    const ledger = [give("gil", "ana", 50, "2025-03-01T08:00:00Z"), give("gil", "ana", 30, "2026-11-09T08:00:00Z")];
    const manual = { personId: "gil", canGive: true, allowance: 100, resetPeriod: "manual" as const, manualResetAt: null };
    expect(allowanceSummary(ledger, "gil", effectiveGiving(DEFAULTS, manual), at(now), TZ)).toMatchObject({ used: 80, remaining: 20, resetsOn: null });
    const reset = { ...manual, manualResetAt: at("2026-11-01T00:00:00Z") };
    expect(allowanceSummary(ledger, "gil", effectiveGiving(DEFAULTS, reset), at(now), TZ)).toMatchObject({ used: 30, remaining: 70 });
    // The company-wide reset works the same way.
    expect(allowanceSummary(ledger, "gil", effectiveGiving({ ...DEFAULTS, allowanceResetAt: at("2026-11-10T00:00:00Z") }, manual), at(now), TZ)).toMatchObject({ used: 0, remaining: 100 });
  });

  it("a plain number is still a monthly allowance (Phase 2 callers)", () => {
    expect(allowanceSummary([give("gil", "ana", 10, "2026-11-02T08:00:00Z")], "gil", 100, at(now), TZ)).toEqual({
      allowance: 100,
      used: 10,
      remaining: 90,
      period: "monthly",
      resetsOn: { year: 2026, month: 12, day: 1 },
    });
  });
});

describe("checkGive with giving off", () => {
  const config = { pointsEnabled: true, pointOptions: [0, 10, 25, 50] };
  const recipients = (...amounts: number[]) => amounts.map((amount, i) => ({ personId: `p${i}`, amount }));

  it("refuses points but lets plain kudos through", () => {
    expect(checkGive({ giverId: "gil", recipients: recipients(10), config, remaining: 100, canGive: false })).toEqual({
      ok: false,
      problem: "giving_off",
      message: GIVING_OFF_MESSAGE,
    });
    expect(checkGive({ giverId: "gil", recipients: recipients(0, 0), config, remaining: 0, canGive: false })).toEqual({ ok: true, total: 0 });
  });

  it("names the period when the allowance runs out", () => {
    expect(checkGive({ giverId: "gil", recipients: recipients(50), config, remaining: 20, period: "weekly" })).toMatchObject({
      problem: "over_allowance",
      message: "That's 50 points, but you have 20 points left to give this week.",
    });
  });
});

describe("MemoryStore mirrors create_kudos_with_points", () => {
  const person = (id: string): Person => ({ id, slackUserId: null, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
  function store(settings: Partial<Settings> = {}, now = "2026-11-11T10:00:00Z") {
    const s = new MemoryStore({ people: ["gil", "ana", "bo"].map(person) });
    s.settings = { ...s.settings, ...settings };
    s.now = () => at(now);
    return s;
  }
  const kudos = (s: MemoryStore, giverId: string, points: number[], recipientIds = ["ana", "bo"].slice(0, points.length)) =>
    s.insertKudosWithPoints({ giverId, recipientIds, points, templateId: null, message: "thanks", source: "slash_command", contextPermalink: null, timeZone: TZ });

  it("defaults keep today's rule: 100 a month", async () => {
    const s = store();
    await kudos(s, "gil", [50, 50]);
    await expect(kudos(s, "gil", [10])).rejects.toThrow("Not enough points left this month: 100 of 100 used, 10 more requested");
  });

  it("giving off refuses points (nothing saved) but saves plain kudos", async () => {
    const s = store();
    await s.savePersonGiving({ personId: "gil", canGive: false, allowance: null, resetPeriod: null });
    await expect(kudos(s, "gil", [10])).rejects.toThrow(PointsRuleError);
    await expect(kudos(s, "gil", [10])).rejects.toThrow(/Giving points is turned off for you/);
    expect(s.kudos).toHaveLength(0);
    await kudos(s, "gil", [0]);
    expect(s.kudos).toHaveLength(1);
    expect(s.ledger).toHaveLength(0);
    // The company default switch covers people without their own setting.
    s.settings.givingEnabledDefault = false;
    await expect(kudos(s, "ana", [10], ["bo"])).rejects.toThrow(/turned off for you/);
  });

  it("uses the person's own amount and period", async () => {
    const s = store();
    await s.savePersonGiving({ personId: "gil", canGive: true, allowance: 20, resetPeriod: "weekly" });
    await kudos(s, "gil", [10, 10]);
    await expect(kudos(s, "gil", [10])).rejects.toThrow("Not enough points left this week: 20 of 20 used, 10 more requested");
    // Next week it's back (and not a point more).
    s.now = () => at("2026-11-15T08:00:00Z");
    await kudos(s, "gil", [10, 10]);
    await expect(kudos(s, "gil", [10])).rejects.toThrow(/20 of 20 used/);
  });

  it("a person's reset or 'reset allowances now' starts a fresh window; saving their row keeps the reset", async () => {
    const s = store({ allowancePeriod: "manual", monthlyAllowance: 25 });
    await kudos(s, "gil", [25]);
    await expect(kudos(s, "gil", [10])).rejects.toThrow("Not enough points left since the last reset: 25 of 25 used, 10 more requested");
    s.now = () => at("2026-11-11T11:00:00Z");
    await s.resetAllowances("gil");
    s.now = () => at("2026-11-11T11:00:01Z");
    await kudos(s, "gil", [25]);
    await s.savePersonGiving({ personId: "gil", canGive: true, allowance: null, resetPeriod: null });
    expect((await s.getPersonGiving("gil"))?.manualResetAt).toEqual(at("2026-11-11T11:00:00Z"));
    await expect(kudos(s, "gil", [10])).rejects.toThrow(/25 of 25 used/);

    // Everyone at once.
    s.now = () => at("2026-11-11T12:00:00Z");
    await s.resetAllowances(null);
    expect(s.settings.allowanceResetAt).toEqual(at("2026-11-11T12:00:00Z"));
    s.now = () => at("2026-11-11T12:00:01Z");
    await kudos(s, "gil", [25]);
    await kudos(s, "ana", [25], ["bo"]);
  });

  it("a reset of someone without a row doesn't pin their on/off switch", async () => {
    const s = store();
    await s.resetAllowances("ana");
    expect(await s.getPersonGiving("ana")).toMatchObject({ canGive: null, allowance: null, resetPeriod: null });
    s.settings.givingEnabledDefault = false;
    expect((await givingFor(s, "ana")).canGive).toBe(false);
  });

  it("validates what an admin saves", async () => {
    const s = store();
    await expect(s.savePersonGiving({ personId: "nobody", canGive: true, allowance: null, resetPeriod: null })).rejects.toThrow(/not found/);
    await expect(s.savePersonGiving({ personId: "gil", canGive: true, allowance: -1, resetPeriod: null })).rejects.toThrow(/0 to 100,000/);
    await expect(s.savePersonGiving({ personId: "gil", canGive: true, allowance: 1.5, resetPeriod: null })).rejects.toThrow(/whole number/);
  });

  it("the points snapshot has no allowance for someone with giving off (their balance still shows)", async () => {
    const s = store();
    await s.adjustPoints({ personId: "gil", amount: 40, reason: "test credit", actor: "test" });
    expect(await pointsSnapshot(s, "gil", s.now(), TZ)).toMatchObject({ allowance: { allowance: 100, remaining: 100 }, balance: { available: 40 } });
    await s.savePersonGiving({ personId: "gil", canGive: false, allowance: null, resetPeriod: null });
    expect(await pointsSnapshot(s, "gil", s.now(), TZ)).toMatchObject({ giving: { canGive: false }, allowance: null, balance: { available: 40 } });
  });

  it("givingAllowance reads only the current window's gives", async () => {
    const s = store({ allowancePeriod: "weekly", monthlyAllowance: 50 });
    s.ledger.push(give("gil", "ana", 30, "2026-11-01T08:00:00Z"), give("gil", "ana", 20, "2026-11-09T08:00:00Z"));
    expect(await givingAllowance(s, "gil", await givingFor(s, "gil"), s.now(), TZ)).toMatchObject({ used: 20, remaining: 30, period: "weekly" });
  });
});
