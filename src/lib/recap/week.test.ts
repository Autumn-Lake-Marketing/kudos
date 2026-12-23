import { describe, expect, it } from "vitest";
import { DEFAULT_TIMEZONE } from "@/lib/config";
import { zonedParts } from "@/lib/time/zoned";
import { isInWindow, previousWeek, weekContaining } from "./week";

const TZ = DEFAULT_TIMEZONE; // Asia/Hebron: UTC+2 in winter, UTC+3 in summer
const HOUR = 3_600_000;

describe("week windows (default timezone Asia/Hebron)", () => {
  it("default timezone is Asia/Hebron", () => {
    expect(TZ).toBe("Asia/Hebron");
  });

  it("runs Sunday 00:00 to the next Sunday 00:00 local time", () => {
    const w = weekContaining(new Date("2026-11-11T12:00:00Z"), TZ);
    expect(w.key).toBe("2026-11-08");
    expect(w.start.toISOString()).toBe("2026-11-07T22:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-11-14T22:00:00.000Z");
    expect(w.lastDate).toEqual({ year: 2026, month: 11, day: 14 });
  });

  it("week boundary: Saturday 23:59:59 local is last week, Sunday 00:00 local is this week (both still Saturday in UTC)", () => {
    const lastSecond = new Date("2026-11-07T21:59:59.999Z");
    const firstSecond = new Date("2026-11-07T22:00:00.000Z");
    expect(lastSecond.getUTCDay()).toBe(6);
    expect(firstSecond.getUTCDay()).toBe(6);
    expect(weekContaining(lastSecond, TZ).key).toBe("2026-11-01");
    expect(weekContaining(firstSecond, TZ).key).toBe("2026-11-08");
    const w = weekContaining(firstSecond, TZ);
    expect(isInWindow(firstSecond, w)).toBe(true);
    expect(isInWindow(lastSecond, w)).toBe(false);
    expect(isInWindow(w.end, w)).toBe(false);
  });

  it("the recap reports on the last completed week, judged in local time", () => {
    // Sunday 08:00 local, when the cron runs.
    expect(previousWeek(new Date("2026-11-15T06:00:00Z"), TZ).key).toBe("2026-11-08");
    // Sunday 00:30 local is already a new week, though it's Saturday 22:30 in UTC.
    expect(previousWeek(new Date("2026-11-14T22:30:00Z"), TZ).key).toBe("2026-11-08");
    // Saturday 23:30 local: the Nov 8 week isn't over yet.
    expect(previousWeek(new Date("2026-11-14T21:30:00Z"), TZ).key).toBe("2026-11-01");
  });

  it("timezone edge: the same instant falls in different weeks in different timezones", () => {
    const instant = new Date("2026-11-07T23:00:00Z"); // Sun 01:00 in Hebron, Sat 18:00 in New York
    expect(weekContaining(instant, "Asia/Hebron").key).toBe("2026-11-08");
    expect(weekContaining(instant, "America/New_York").key).toBe("2026-11-01");
    expect(weekContaining(instant, "UTC").key).toBe("2026-11-01");
  });

  it("DST spring-forward week (Mar 28, 2026) is 167 hours and starts/ends at local midnight", () => {
    const w = weekContaining(new Date("2026-03-25T12:00:00Z"), TZ);
    expect(w.key).toBe("2026-03-22");
    expect(w.start.toISOString()).toBe("2026-03-21T22:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-03-28T21:00:00.000Z");
    expect((w.end.getTime() - w.start.getTime()) / HOUR).toBe(167);
    for (const edge of [w.start, w.end]) expect(zonedParts(edge, TZ)).toMatchObject({ hour: 0, minute: 0, weekday: 0 });
  });

  it("DST fall-back week (Oct 24, 2026) is 169 hours", () => {
    const w = weekContaining(new Date("2026-10-21T12:00:00Z"), TZ);
    expect(w.key).toBe("2026-10-18");
    expect((w.end.getTime() - w.start.getTime()) / HOUR).toBe(169);
    expect(zonedParts(w.end, TZ)).toMatchObject({ hour: 0, weekday: 0 });
  });

  it("handles a week that spans New Year", () => {
    const w = weekContaining(new Date("2026-12-31T12:00:00Z"), TZ);
    expect(w.key).toBe("2026-12-27");
    expect(w.lastDate).toEqual({ year: 2027, month: 1, day: 2 });
  });
});
