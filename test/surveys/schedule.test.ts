import { describe, expect, it } from "vitest";
import type { Survey } from "@/lib/domain/types";
import { closeDue, dueRounds, isRoundOpen, onboardingDue, onboardingRoundKey, pulsePeriod, reminderDue, roundWindow, startDates } from "@/lib/surveys/schedule";

const TZ = "Asia/Hebron";
const at = (iso: string) => new Date(iso);
const survey = (over: Partial<Survey> = {}) =>
  ({ kind: "custom", status: "live", opensAt: null, cadence: null, cadenceDay: null, onboardingDay: null, launchedAt: at("2026-11-01T08:00:00Z"), ...over }) as Survey;

describe("pulse periods", () => {
  it("monthly: the month's key and its day; quarterly: the quarter's key and its first month's day (local time)", () => {
    expect(pulsePeriod(at("2026-12-15T10:00:00Z"), TZ, "monthly", 3)).toEqual({ key: "2026-12", opensOn: { year: 2026, month: 12, day: 3 } });
    // 23:30 UTC on Nov 30 is already Dec 1 in Hebron.
    expect(pulsePeriod(at("2026-11-30T23:30:00Z"), TZ, "monthly", 1).key).toBe("2026-12");
    expect(pulsePeriod(at("2026-11-15T10:00:00Z"), TZ, "quarterly", 5)).toEqual({ key: "2026-Q4", opensOn: { year: 2026, month: 10, day: 5 } });
    expect(pulsePeriod(at("2027-02-15T10:00:00Z"), TZ, "quarterly", 5)).toEqual({ key: "2027-Q1", opensOn: { year: 2027, month: 1, day: 5 } });
  });

  it("opens once per period: the first round at launch, later ones from their day on, never a missed period", () => {
    const pulse = survey({ kind: "pulse", cadence: "monthly", cadenceDay: 10 });
    expect(dueRounds({ survey: pulse, existingKeys: new Set(), now: at("2026-11-20T06:00:00Z"), timeZone: TZ })).toEqual([{ roundKey: "2026-11", personId: null }]);
    expect(dueRounds({ survey: pulse, existingKeys: new Set(["2026-11"]), now: at("2026-11-25T06:00:00Z"), timeZone: TZ })).toEqual([]);
    expect(dueRounds({ survey: pulse, existingKeys: new Set(["2026-11"]), now: at("2026-12-09T06:00:00Z"), timeZone: TZ })).toEqual([]);
    expect(dueRounds({ survey: pulse, existingKeys: new Set(["2026-11"]), now: at("2026-12-10T06:00:00Z"), timeZone: TZ })).toEqual([{ roundKey: "2026-12", personId: null }]);
    // Down all of January: February opens on its day, January is never back-filled.
    expect(dueRounds({ survey: pulse, existingKeys: new Set(["2026-11", "2026-12"]), now: at("2027-02-11T06:00:00Z"), timeZone: TZ })).toEqual([{ roundKey: "2027-02", personId: null }]);
  });
});

describe("custom surveys", () => {
  it("one round: at launch, or from opensAt; drafts and archived surveys never", () => {
    expect(dueRounds({ survey: survey(), existingKeys: new Set(), now: at("2026-11-02T06:00:00Z"), timeZone: TZ })).toEqual([{ roundKey: "once", personId: null }]);
    expect(dueRounds({ survey: survey(), existingKeys: new Set(["once"]), now: at("2026-11-02T06:00:00Z"), timeZone: TZ })).toEqual([]);
    const later = survey({ opensAt: at("2026-11-05T00:00:00Z") });
    expect(dueRounds({ survey: later, existingKeys: new Set(), now: at("2026-11-04T23:00:00Z"), timeZone: TZ })).toEqual([]);
    expect(dueRounds({ survey: later, existingKeys: new Set(), now: at("2026-11-05T00:00:00Z"), timeZone: TZ })).toHaveLength(1);
    expect(dueRounds({ survey: survey({ status: "draft", launchedAt: null }), existingKeys: new Set(), now: at("2026-11-05T00:00:00Z"), timeZone: TZ })).toEqual([]);
    expect(dueRounds({ survey: survey({ status: "archived" }), existingKeys: new Set(), now: at("2026-11-05T00:00:00Z"), timeZone: TZ })).toEqual([]);
  });
});

describe("onboarding check-ins", () => {
  const starts = startDates([
    { personId: "ann", kind: "work_anniversary", month: 11, day: 3, year: 2026 },
    { personId: "ben", kind: "work_anniversary", month: 10, day: 1, year: 2026 },
    { personId: "cy", kind: "birthday", month: 11, day: 3, year: 1990 },
    { personId: "dee", kind: "work_anniversary", month: 11, day: 20, year: 2026 },
  ]);

  it("start dates come from work anniversaries only", () => {
    expect([...starts.keys()].sort()).toEqual(["ann", "ben", "dee"]);
  });

  it("Day 7 / 30 / 60 / 90 after the start date in the company timezone, with a few grace days for a missed run", () => {
    const start = { year: 2026, month: 11, day: 3 };
    const liveOn = { year: 2026, month: 11, day: 1 };
    expect(onboardingDue({ start, day: 7, liveOn, today: { year: 2026, month: 11, day: 9 } })).toBe(false);
    expect(onboardingDue({ start, day: 7, liveOn, today: { year: 2026, month: 11, day: 10 } })).toBe(true);
    expect(onboardingDue({ start, day: 7, liveOn, today: { year: 2026, month: 11, day: 16 } })).toBe(true);
    expect(onboardingDue({ start, day: 7, liveOn, today: { year: 2026, month: 11, day: 17 } })).toBe(false);
    expect(onboardingDue({ start, day: 30, liveOn, today: { year: 2026, month: 12, day: 3 } })).toBe(true);
    expect(onboardingDue({ start, day: 60, liveOn, today: { year: 2027, month: 1, day: 2 } })).toBe(true);
    expect(onboardingDue({ start, day: 90, liveOn, today: { year: 2027, month: 2, day: 1 } })).toBe(true);
    // The day turns at local midnight: 22:30 UTC on Nov 9 is Nov 10 in Hebron.
    const ann = survey({ kind: "onboarding", onboardingDay: 7 });
    expect(dueRounds({ survey: ann, existingKeys: new Set(), now: at("2026-11-09T21:30:00Z"), timeZone: TZ, starts })).toEqual([]);
    expect(dueRounds({ survey: ann, existingKeys: new Set(), now: at("2026-11-09T22:30:00Z"), timeZone: TZ, starts })).toEqual([{ roundKey: "p:ann:d7", personId: "ann" }]);
  });

  it("never back-fills people who started before the survey went live, and opens each person's round once", () => {
    const d30 = survey({ kind: "onboarding", onboardingDay: 30, launchedAt: at("2026-10-15T08:00:00Z") });
    // ben started Oct 1, before it went live on Oct 15: never asked, even on his day.
    expect(dueRounds({ survey: d30, existingKeys: new Set(), now: at("2026-10-31T06:00:00Z"), timeZone: TZ, starts })).toEqual([]);
    expect(dueRounds({ survey: d30, existingKeys: new Set(), now: at("2026-12-03T06:00:00Z"), timeZone: TZ, starts })).toEqual([{ roundKey: "p:ann:d30", personId: "ann" }]);
    expect(dueRounds({ survey: d30, existingKeys: new Set([onboardingRoundKey("ann", 30)]), now: at("2026-12-04T06:00:00Z"), timeZone: TZ, starts })).toEqual([]);
    // Only people who may be asked (counted teammates).
    expect(dueRounds({ survey: d30, existingKeys: new Set(), now: at("2026-12-03T06:00:00Z"), timeZone: TZ, starts, eligible: new Set(["dee"]) })).toEqual([]);
  });
});

describe("reminders and closing", () => {
  const now = at("2026-12-01T06:00:00Z");
  const { opensAt, closesAt } = roundWindow(now, 7);
  const round = { opensAt, closesAt, closedAt: null, remindedAt: null };

  it("a round is open for its days", () => {
    expect(closesAt.toISOString()).toBe("2026-12-08T06:00:00.000Z");
    expect(isRoundOpen(round, at("2026-12-07T06:00:00Z"))).toBe(true);
    expect(isRoundOpen(round, closesAt)).toBe(false);
  });

  it("the reminder goes in the run about a day before the close (whatever minute the cron runs), once", () => {
    expect(reminderDue(round, at("2026-12-06T05:59:00Z"))).toBe(false);
    expect(reminderDue(round, at("2026-12-07T05:59:30Z"))).toBe(true);
    expect(reminderDue(round, at("2026-12-07T06:00:30Z"))).toBe(true);
    expect(reminderDue({ ...round, remindedAt: at("2026-12-07T06:00:00Z") }, at("2026-12-07T07:00:00Z"))).toBe(false);
    expect(reminderDue({ ...round, closedAt: at("2026-12-07T01:00:00Z") }, at("2026-12-07T06:00:00Z"))).toBe(false);
    // A 3-day onboarding round gets its reminder the day before too.
    const short = roundWindow(now, 3);
    expect(reminderDue({ ...short, closedAt: null, remindedAt: null }, at("2026-12-02T06:00:00Z"))).toBe(false);
    expect(reminderDue({ ...short, closedAt: null, remindedAt: null }, at("2026-12-03T06:00:10Z"))).toBe(true);
  });

  it("never in the round's first 12 hours (a 1-day round's invite isn't followed by its reminder)", () => {
    const day = roundWindow(now, 1);
    const fresh = { ...day, closedAt: null, remindedAt: null };
    expect(reminderDue(fresh, now)).toBe(false);
    expect(reminderDue(fresh, at("2026-12-01T17:59:00Z"))).toBe(false);
    expect(reminderDue(fresh, at("2026-12-01T18:00:00Z"))).toBe(true);
  });

  it("closes once its time is up", () => {
    expect(closeDue(round, at("2026-12-08T05:59:59Z"))).toBe(false);
    expect(closeDue(round, closesAt)).toBe(true);
    expect(closeDue({ ...round, closedAt: closesAt }, at("2026-12-09T00:00:00Z"))).toBe(false);
  });
});
