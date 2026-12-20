import { describe, expect, it } from "vitest";
import { fromFixed, hanukkah, hebrewYearLength, isHebrewLeapYear, passover, roshHashanah, toFixed, yomKippur } from "@/lib/dates/hebrew";
import { BUILTIN_DATES, BUILTIN_KEYS, checkSpecialDate, everySpecialDate, HOLIDAY_SETS, nextBuiltin, nextCustom, upcomingSpecialDates } from "@/lib/dates/special";
import type { BuiltinDateKey, SpecialDate } from "@/lib/domain/types";
import { toIsoDate, type CalendarDate } from "@/lib/time/zoned";
import { readMigrations } from "../db/migrations";

const iso = (d: CalendarDate) => toIsoDate(d);
const on = (key: BuiltinDateKey, year: number) => iso(BUILTIN_DATES.find((d) => d.key === key)!.on(year));
const custom = (over: Partial<SpecialDate>): SpecialDate => ({
  id: over.id ?? "c1",
  name: "Company day",
  month: 3,
  day: 1,
  year: null,
  recurringYearly: true,
  note: null,
  builtinKey: null,
  hidden: false,
  createdBy: "a@example.com",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});

describe("the Hebrew calendar conversion", () => {
  it("fixed day numbers round-trip (R.D. 1 = Jan 1, year 1)", () => {
    expect(fromFixed(1)).toEqual({ year: 1, month: 1, day: 1 });
    expect(toFixed({ year: 1970, month: 1, day: 1 })).toBe(719_163);
    for (const d of [{ year: 2026, month: 2, day: 28 }, { year: 2028, month: 2, day: 29 }, { year: 1999, month: 12, day: 31 }]) expect(fromFixed(toFixed(d))).toEqual(d);
  });

  it("year lengths are always 353–355 or 383–385 days, and leap years have 13 months", () => {
    for (let y = 5700; y <= 5900; y++) {
      const n = hebrewYearLength(y);
      expect(isHebrewLeapYear(y) ? [383, 384, 385] : [353, 354, 355], String(y)).toContain(n);
    }
    expect(isHebrewLeapYear(5784)).toBe(true);
    expect(isHebrewLeapYear(5786)).toBe(false);
    expect(isHebrewLeapYear(5787)).toBe(true);
  });

  it("known dates: Rosh Hashanah, Yom Kippur, Hanukkah and Passover in 2024–2027", () => {
    expect([2024, 2025, 2026, 2027].map((y) => [iso(roshHashanah(y)), iso(yomKippur(y)), iso(hanukkah(y)), iso(passover(y))])).toEqual([
      ["2024-10-03", "2024-10-12", "2024-12-26", "2024-04-23"],
      ["2025-09-23", "2025-10-02", "2025-12-15", "2025-04-13"],
      ["2026-09-12", "2026-09-21", "2026-12-05", "2026-04-02"],
      ["2027-10-02", "2027-10-11", "2027-12-25", "2027-04-22"],
    ]);
  });

  it("matches the runtime's own Hebrew calendar (Intl / ICU) for every year 2000–2080", () => {
    const hebrew = new Intl.DateTimeFormat("en-u-ca-hebrew", { timeZone: "UTC", month: "long", day: "numeric" });
    const name = (d: CalendarDate) => hebrew.format(new Date(Date.UTC(d.year, d.month - 1, d.day)));
    for (let y = 2000; y <= 2080; y++) {
      expect(name(roshHashanah(y)), `${y} Rosh Hashanah`).toBe("1 Tishri");
      expect(name(yomKippur(y)), `${y} Yom Kippur`).toBe("10 Tishri");
      expect(name(hanukkah(y)), `${y} Hanukkah`).toBe("25 Kislev");
      expect(name(passover(y)), `${y} Passover`).toBe("15 Nisan");
    }
  });
});

describe("built-in dates", () => {
  it("2026", () => {
    expect(Object.fromEntries(BUILTIN_KEYS.map((k) => [k, on(k, 2026)]))).toEqual({
      new_years_day: "2026-01-01",
      valentines_day: "2026-02-14",
      st_patricks_day: "2026-03-17",
      passover: "2026-04-02",
      memorial_day: "2026-05-25",
      independence_day: "2026-07-04",
      labor_day: "2026-09-07",
      rosh_hashanah: "2026-09-12",
      yom_kippur: "2026-09-21",
      halloween: "2026-10-31",
      thanksgiving: "2026-11-26",
      hanukkah: "2026-12-05",
      christmas_eve: "2026-12-24",
      christmas_day: "2026-12-25",
      new_years_eve: "2026-12-31",
      // Added with the holiday sets (Dec 20, 2026).
      tu_bishvat: "2026-02-02",
      purim: "2026-03-03",
      yom_hashoah: "2026-04-14",
      yom_hazikaron: "2026-04-21",
      yom_haatzmaut: "2026-04-22",
      lag_baomer: "2026-05-05",
      shavuot: "2026-05-22",
      tisha_bav: "2026-07-23",
      sukkot: "2026-09-26",
      shemini_atzeret: "2026-10-03",
    });
  });

  it("2027", () => {
    expect(Object.fromEntries(BUILTIN_KEYS.map((k) => [k, on(k, 2027)]))).toEqual({
      new_years_day: "2027-01-01",
      valentines_day: "2027-02-14",
      st_patricks_day: "2027-03-17",
      passover: "2027-04-22",
      memorial_day: "2027-05-31",
      independence_day: "2027-07-04",
      labor_day: "2027-09-06",
      rosh_hashanah: "2027-10-02",
      yom_kippur: "2027-10-11",
      halloween: "2027-10-31",
      thanksgiving: "2027-11-25",
      hanukkah: "2027-12-25",
      christmas_eve: "2027-12-24",
      christmas_day: "2027-12-25",
      new_years_eve: "2027-12-31",
      // Added with the holiday sets (Dec 20, 2026). 5787 is a leap year: Purim is 14 Adar II.
      tu_bishvat: "2027-01-23",
      purim: "2027-03-23",
      yom_hashoah: "2027-05-04",
      yom_hazikaron: "2027-05-11",
      yom_haatzmaut: "2027-05-12",
      lag_baomer: "2027-05-25",
      shavuot: "2027-06-11",
      tisha_bav: "2027-08-12",
      sukkot: "2027-10-16",
      shemini_atzeret: "2027-10-23",
    });
  });

  it("Memorial Day is always a Monday in May's last week; Thanksgiving the 4th Thursday of November", () => {
    for (let y = 2024; y <= 2040; y++) {
      const m = BUILTIN_DATES.find((d) => d.key === "memorial_day")!.on(y);
      expect(new Date(Date.UTC(y, 4, m.day)).getUTCDay()).toBe(1);
      expect(m.day).toBeGreaterThan(24);
      const t = BUILTIN_DATES.find((d) => d.key === "thanksgiving")!.on(y);
      expect(new Date(Date.UTC(y, 10, t.day)).getUTCDay()).toBe(4);
      expect(t.day).toBeGreaterThanOrEqual(22);
      expect(t.day).toBeLessThanOrEqual(28);
    }
  });

  it("the latest migration's builtin_key check lists exactly these keys (the connector's first 15 among them)", () => {
    const keysIn = (file: string) => {
      const sql = readMigrations().find((m) => m.file === file)!.sql;
      return /builtin_key is null or builtin_key in \(([^)]*)\)/.exec(sql)![1]!.match(/'([a-z_]+)'/g)!.map((s) => s.slice(1, -1));
    };
    // The newest migration that sets the check is the one in force.
    const latest = readMigrations().filter((m) => /builtin_key is null or builtin_key in \(/.test(m.sql)).at(-1)!.file;
    expect(latest).toBe("20261220000100_kudos_scheduled_announcements.sql");
    expect([...keysIn(latest)].sort()).toEqual([...BUILTIN_KEYS].sort());
    for (const key of keysIn("20261218000100_kudos_coach_connector.sql")) expect(BUILTIN_KEYS, key).toContain(key);
  });

  it("next occurrence: this year's when it's still to come (today counts), else next year's", () => {
    expect(iso(nextBuiltin("christmas_day", { year: 2026, month: 12, day: 16 }))).toBe("2026-12-25");
    expect(iso(nextBuiltin("christmas_day", { year: 2026, month: 12, day: 25 }))).toBe("2026-12-25");
    expect(iso(nextBuiltin("christmas_day", { year: 2026, month: 12, day: 26 }))).toBe("2027-12-25");
    expect(iso(nextBuiltin("hanukkah", { year: 2026, month: 12, day: 16 }))).toBe("2027-12-25");
    expect(iso(nextBuiltin("passover", { year: 2026, month: 12, day: 16 }))).toBe("2027-04-22");
  });
});

describe("custom dates", () => {
  it("a yearly Feb 29 falls on Feb 28 in other years, and on Feb 29 in leap years", () => {
    const leap = custom({ month: 2, day: 29 });
    expect(iso(nextCustom(leap, { year: 2026, month: 12, day: 16 })!)).toBe("2027-02-28");
    expect(iso(nextCustom(leap, { year: 2027, month: 3, day: 1 })!)).toBe("2028-02-29");
    expect(iso(nextCustom(leap, { year: 2028, month: 2, day: 29 })!)).toBe("2028-02-29");
  });

  it("a one-off date comes up once, then it's past", () => {
    const once = custom({ recurringYearly: false, year: 2027, month: 1, day: 15 });
    expect(iso(nextCustom(once, { year: 2026, month: 12, day: 16 })!)).toBe("2027-01-15");
    expect(nextCustom(once, { year: 2027, month: 1, day: 16 })).toBeNull();
  });

  it("checkSpecialDate mirrors the table: a real day, Feb 29 only repeating or in a leap year, a year exactly when it doesn't repeat", () => {
    const base = { name: "Founders' day", month: 6, day: 1, recurringYearly: true, year: null, note: null };
    expect(checkSpecialDate(base)).toBeNull();
    expect(checkSpecialDate({ ...base, month: 2, day: 29 })).toBeNull();
    expect(checkSpecialDate({ ...base, month: 2, day: 30 })).toMatch(/isn't in that month/);
    expect(checkSpecialDate({ ...base, month: 4, day: 31 })).toMatch(/isn't in that month/);
    expect(checkSpecialDate({ ...base, month: 13 })).toMatch(/month/);
    expect(checkSpecialDate({ ...base, name: "  " })).toMatch(/name/);
    expect(checkSpecialDate({ ...base, name: "x".repeat(81) })).toMatch(/80/);
    expect(checkSpecialDate({ ...base, note: "x".repeat(301) })).toMatch(/300/);
    expect(checkSpecialDate({ ...base, year: 2027 })).toMatch(/no year/);
    expect(checkSpecialDate({ ...base, recurringYearly: false, year: null })).toMatch(/year/);
    expect(checkSpecialDate({ ...base, recurringYearly: false, year: 2027, month: 2, day: 29 })).toMatch(/2027 has no February 29/);
    expect(checkSpecialDate({ ...base, recurringYearly: false, year: 2028, month: 2, day: 29 })).toBeNull();
  });
});

describe("the upcoming list", () => {
  const today = { year: 2026, month: 12, day: 16 };

  it("built-ins and custom dates, soonest first; hidden built-ins left out (unless asked for)", () => {
    const saved = [custom({ id: "c1", name: "Year-end party", month: 12, day: 18 }), custom({ id: "h", builtinKey: "christmas_eve", hidden: true, month: null, day: null, name: "Christmas Eve" })];
    const list = upcomingSpecialDates({ today, days: 30, saved, sets: HOLIDAY_SETS });
    expect(list.map((d) => [iso(d.date), d.name, d.builtin, d.inDays])).toEqual([
      ["2026-12-18", "Year-end party", false, 2],
      ["2026-12-25", "Christmas Day", true, 9],
      ["2026-12-31", "New Year's Eve", true, 15],
      ["2027-01-01", "New Year's Day", true, 16],
    ]);
    const all = upcomingSpecialDates({ today, days: 30, saved, sets: HOLIDAY_SETS, includeHidden: true });
    expect(all.map((d) => d.name)).toContain("Christmas Eve");
  });

  it("the window includes today and ends after `days` days", () => {
    expect(upcomingSpecialDates({ today: { year: 2026, month: 12, day: 25 }, days: 1, saved: [], sets: HOLIDAY_SETS }).map((d) => d.name)).toEqual(["Christmas Day"]);
    expect(upcomingSpecialDates({ today, days: 0, saved: [], sets: HOLIDAY_SETS })).toEqual([]);
    // A year ahead of Dec 16, 2026: every built-in but Hanukkah (Dec 5 is past; the next is Dec 25, 2027, 374 days away).
    const year = upcomingSpecialDates({ today, days: 366, saved: [], sets: HOLIDAY_SETS });
    expect(year.filter((d) => d.builtin)).toHaveLength(BUILTIN_KEYS.length - 1);
    expect(year.map((d) => d.name)).not.toContain("Hanukkah (first day)");
    // The admin page lists every built-in (hidden ones too) at its next occurrence, and no past one-off date.
    const every = everySpecialDate({ today, saved: [custom({ id: "h", builtinKey: "hanukkah", hidden: true, month: null, day: null }), custom({ id: "old", recurringYearly: false, year: 2026, month: 1, day: 2 })] });
    expect(every.filter((d) => d.builtin)).toHaveLength(BUILTIN_KEYS.length);
    expect(every.find((d) => d.builtinKey === "hanukkah")).toMatchObject({ inDays: 374 });
    expect(every.map((d) => d.customId)).not.toContain("old");
  });
});
