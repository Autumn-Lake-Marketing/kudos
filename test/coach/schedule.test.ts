import { describe, expect, it } from "vitest";
import { MAX_SCHEDULE_DAYS } from "@/lib/coach/limits";
import { checkScheduleTime, formatScheduleTime, localFields, parseProposedSendAt, parseScheduleInput, scheduleDateBounds, schedulePrefill, scheduledText } from "@/lib/coach/schedule";
import { zonedParts, zonedWallTimeToInstant } from "@/lib/time/zoned";

// Scheduling a Coach announcement (pure): the admin's date and time read in KUDOS_TIMEZONE across
// DST changes, the window (after now, at most 366 days ahead), the prefill from the bot's proposed
// time or day, and the bot's proposed_send_at.

const HEBRON = "Asia/Hebron";
const NY = "America/New_York";
const NOW = new Date("2026-12-20T10:00:00Z"); // 12:00 in Hebron (UTC+2 in winter)

describe("a wall-clock time to an instant", () => {
  it("Asia/Hebron in winter is UTC+2", () => {
    expect(zonedWallTimeToInstant({ year: 2026, month: 12, day: 24, hour: 9, minute: 0 }, HEBRON)).toEqual({ ok: true, at: new Date("2026-12-24T07:00:00Z"), repeated: false });
  });

  it("across DST (America/New_York): a skipped time is refused, a repeated one is the first of the two, either side is exact", () => {
    // Mar 14, 2027: 02:00 → 03:00.
    expect(zonedWallTimeToInstant({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, NY)).toEqual({ ok: false, reason: "skipped" });
    expect(zonedWallTimeToInstant({ year: 2027, month: 3, day: 14, hour: 1, minute: 59 }, NY)).toMatchObject({ ok: true, at: new Date("2027-03-14T06:59:00Z") });
    expect(zonedWallTimeToInstant({ year: 2027, month: 3, day: 14, hour: 3, minute: 0 }, NY)).toMatchObject({ ok: true, at: new Date("2027-03-14T07:00:00Z") });
    // Nov 7, 2027: 02:00 → 01:00, so 01:30 happens twice (EDT first, then EST).
    expect(zonedWallTimeToInstant({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, NY)).toEqual({ ok: true, at: new Date("2027-11-07T05:30:00Z"), repeated: true });
    expect(zonedWallTimeToInstant({ year: 2027, month: 11, day: 7, hour: 9, minute: 0 }, NY)).toEqual({ ok: true, at: new Date("2027-11-07T14:00:00Z"), repeated: false });
    expect(zonedWallTimeToInstant({ year: 2027, month: 7, day: 1, hour: 9, minute: 0 }, NY)).toEqual({ ok: true, at: new Date("2027-07-01T13:00:00Z"), repeated: false });
  });

  it("every wall time it returns reads back as that wall time (a year of Hebron hours)", () => {
    for (let day = 0; day < 366; day += 1) {
      const date = new Date(Date.UTC(2027, 0, 1 + day));
      for (const hour of [0, 1, 2, 3, 9, 23]) {
        const t = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour, minute: 15 };
        const r = zonedWallTimeToInstant(t, HEBRON);
        if (!r.ok) continue;
        const back = zonedParts(r.at, HEBRON);
        expect({ year: back.year, month: back.month, day: back.day, hour: back.hour, minute: back.minute }).toEqual(t);
      }
    }
  });
});

describe("the scheduler form", () => {
  const opts = { now: NOW, timeZone: HEBRON };

  it("a future date and time in the app time zone becomes that instant", () => {
    expect(parseScheduleInput({ date: "2026-12-24", time: "09:00" }, opts)).toEqual({ ok: true, at: new Date("2026-12-24T07:00:00Z") });
    expect(parseScheduleInput({ date: "2026-12-20", time: "12:01" }, opts)).toEqual({ ok: true, at: new Date("2026-12-20T10:01:00Z") });
    // Seconds (some browsers send them) are ignored.
    expect(parseScheduleInput({ date: "2026-12-24", time: "09:00:00" }, opts)).toEqual({ ok: true, at: new Date("2026-12-24T07:00:00Z") });
  });

  it("refuses the past (now included) and more than a year ahead, with a clear message", () => {
    expect(parseScheduleInput({ date: "2026-12-20", time: "12:00" }, opts)).toEqual({ ok: false, error: "That time has already passed in Asia/Hebron. Pick a time in the future." });
    expect(parseScheduleInput({ date: "2026-12-19", time: "18:00" }, opts)).toMatchObject({ ok: false, error: expect.stringContaining("already passed") });
    expect(parseScheduleInput({ date: "2027-12-22", time: "09:00" }, opts)).toEqual({ ok: false, error: "Pick a time within a year (by Dec 21, 2027)." });
    expect(parseScheduleInput({ date: "2027-12-21", time: "09:00" }, opts)).toMatchObject({ ok: true });
    expect(checkScheduleTime(new Date(NOW.getTime() + MAX_SCHEDULE_DAYS * 86_400_000), opts)).toBeNull();
    expect(checkScheduleTime(new Date(NOW.getTime() + MAX_SCHEDULE_DAYS * 86_400_000 + 60_000), opts)).toMatch(/within a year/);
  });

  it("refuses a missing or made-up date or time", () => {
    expect(parseScheduleInput({ date: "", time: "09:00" }, opts)).toEqual({ ok: false, error: "Pick a date." });
    expect(parseScheduleInput({ date: "2027-02-30", time: "09:00" }, opts)).toEqual({ ok: false, error: "Pick a date." });
    expect(parseScheduleInput({ date: "2027-01-05", time: "" }, opts)).toEqual({ ok: false, error: "Pick a time (hours and minutes)." });
    expect(parseScheduleInput({ date: "2027-01-05", time: "24:00" }, opts)).toEqual({ ok: false, error: "Pick a time (hours and minutes)." });
    expect(parseScheduleInput({ date: "2027-01-05", time: "9am" }, opts)).toEqual({ ok: false, error: "Pick a time (hours and minutes)." });
  });

  it("a time the clocks skip is refused and says why (America/New_York, and Hebron's own spring change)", () => {
    expect(parseScheduleInput({ date: "2027-03-14", time: "02:30" }, { now: NOW, timeZone: NY })).toEqual({
      ok: false,
      error: "02:30 doesn't exist on Mar 14, 2027 in America/New_York (the clocks go forward then). Pick another time.",
    });
    // Hebron's spring change comes from the runtime's time zone data (its date varies), so find it.
    let skipped: { date: string; time: string } | null = null;
    for (let day = 0; day < 200 && !skipped; day += 1) {
      const date = new Date(Date.UTC(2027, 0, 1 + day));
      for (let hour = 0; hour < 24 && !skipped; hour += 1) {
        const t = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour, minute: 30 };
        if (!zonedWallTimeToInstant(t, HEBRON).ok) skipped = { date: date.toISOString().slice(0, 10), time: `${String(hour).padStart(2, "0")}:30` };
      }
    }
    expect(skipped).not.toBeNull();
    expect(parseScheduleInput(skipped!, opts)).toMatchObject({ ok: false, error: expect.stringContaining("(the clocks go forward then)") });
  });

  it("shows a scheduled time with the zone; the date field's bounds are today and a year ahead", () => {
    expect(formatScheduleTime(new Date("2026-12-24T07:00:00Z"), HEBRON)).toBe("Thu, Dec 24, 2026, 9:00 AM");
    expect(scheduledText(new Date("2026-12-24T07:00:00Z"), HEBRON)).toBe("Thu, Dec 24, 2026, 9:00 AM (Asia/Hebron)");
    expect(localFields(new Date("2026-12-24T07:05:00Z"), HEBRON)).toEqual({ date: "2026-12-24", time: "09:05" });
    expect(scheduleDateBounds(opts)).toEqual({ min: "2026-12-20", max: "2027-12-21" });
  });
});

describe("the prefill", () => {
  const opts = { now: NOW, timeZone: HEBRON };

  it("the bot's proposed time, else its proposed day at 09:00, while still to come; else no date and 09:00", () => {
    expect(schedulePrefill({ proposedSendAt: new Date("2026-12-24T15:30:00Z"), proposedDate: "2026-12-23" }, opts)).toEqual({ date: "2026-12-24", time: "17:30" });
    expect(schedulePrefill({ proposedSendAt: null, proposedDate: "2026-12-23" }, opts)).toEqual({ date: "2026-12-23", time: "09:00" });
    // Today at 09:00 has passed (it's noon): no date.
    expect(schedulePrefill({ proposedSendAt: null, proposedDate: "2026-12-20" }, opts)).toEqual({ date: "", time: "09:00" });
    expect(schedulePrefill({ proposedSendAt: new Date("2026-12-20T09:00:00Z"), proposedDate: null }, opts)).toEqual({ date: "", time: "09:00" });
    expect(schedulePrefill({ proposedSendAt: null, proposedDate: null }, opts)).toEqual({ date: "", time: "09:00" });
  });
});

describe("the bot's proposed_send_at", () => {
  const opts = { now: NOW, timeZone: HEBRON };

  it("ISO 8601 with an offset, or YYYY-MM-DDTHH:MM read in the app time zone", () => {
    expect(parseProposedSendAt("2026-12-24T09:00:00+02:00", opts)).toEqual({ ok: true, at: new Date("2026-12-24T07:00:00Z") });
    expect(parseProposedSendAt("2026-12-24T07:00Z", opts)).toEqual({ ok: true, at: new Date("2026-12-24T07:00:00Z") });
    expect(parseProposedSendAt("2026-12-24T07:00:00.000Z", opts)).toEqual({ ok: true, at: new Date("2026-12-24T07:00:00Z") });
    expect(parseProposedSendAt("2026-12-24T09:00", opts)).toEqual({ ok: true, at: new Date("2026-12-24T07:00:00Z") });
  });

  it("from now to a year ahead; never a made-up date, a bare date or a time with no zone and seconds", () => {
    expect(parseProposedSendAt("2026-12-20T11:00", opts)).toEqual({ ok: false, error: "proposed_send_at must be from now to a year ahead" });
    expect(parseProposedSendAt("2028-01-01T09:00", opts)).toEqual({ ok: false, error: "proposed_send_at must be from now to a year ahead" });
    expect(parseProposedSendAt("2027-02-30T09:00", opts)).toMatchObject({ ok: false, error: "proposed_send_at isn't a real date and time" });
    expect(parseProposedSendAt("2027-02-30T09:00:00Z", opts)).toMatchObject({ ok: false });
    expect(parseProposedSendAt("2026-12-24", opts)).toMatchObject({ ok: false, error: expect.stringContaining("ISO 8601") });
    expect(parseProposedSendAt("tomorrow at 9", opts)).toMatchObject({ ok: false });
    expect(parseProposedSendAt("2027-03-14T02:30", { now: NOW, timeZone: NY })).toMatchObject({ ok: false, error: expect.stringContaining("clocks go forward") });
  });
});
