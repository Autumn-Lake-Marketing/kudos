/**
 * Special dates (pure): the built-in holidays, computed for each year, and the custom dates admins
 * add (Admin > Recognition > Special dates; table kudos_special_dates), with the next time each
 * one comes round. Dates are calendar days in KUDOS_TIMEZONE (the caller passes "today" there).
 * A custom Feb 29 that repeats is on Feb 28 in other years, like birthdays (observedDay()).
 *
 * Built-ins come in holiday sets (Secular / US, Jewish, Christian / other religious) that admins
 * turn on or off (settings.holiday_sets; default Secular and Jewish on). A built-in counts only
 * while its set is on and it isn't hidden one by one; custom dates always count.
 *
 * checkSpecialDate() mirrors the table's checks (kudos_special_dates_date_check and the length
 * checks), so the form says what's wrong before the database refuses it.
 */
import { observedDay } from "@/lib/celebrations/match";
import type { BuiltinDateKey, HolidaySet, SpecialDate } from "@/lib/domain/types";
import { addDays, isLeapYear, toIsoDate, weekdayOf, type CalendarDate } from "@/lib/time/zoned";
import {
  hanukkah,
  lagBaomer,
  passover,
  purim,
  roshHashanah,
  sheminiAtzeret,
  shavuot,
  sukkot,
  tishaBav,
  tuBishvat,
  yomHaatzmaut,
  yomHashoah,
  yomHazikaron,
  yomKippur,
} from "./hebrew";

export const MAX_SPECIAL_DATE_NAME = 80;
export const MAX_SPECIAL_DATE_NOTE = 300;
/** The upcoming list and the bot's tool look at most this far ahead. */
export const MAX_DAYS_AHEAD = 366;
/** Custom dates an admin can keep (a soft cap for the page). */
export const MAX_CUSTOM_DATES = 500;

/** The nth `weekday` (0 = Sunday) of a month; n = -1 is the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number): CalendarDate {
  if (n > 0) {
    const first = { year, month, day: 1 };
    const offset = (weekday - weekdayOf(first) + 7) % 7;
    return { year, month, day: 1 + offset + (n - 1) * 7 };
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = { year, month, day: lastDay };
  const back = (weekdayOf(last) - weekday + 7) % 7;
  return { year, month, day: lastDay - back };
}

const fixed = (month: number, day: number) => (year: number): CalendarDate => ({ year, month, day });

/** Every holiday set, in the order the page lists them. */
export const HOLIDAY_SETS: readonly HolidaySet[] = ["secular", "jewish", "other_religious"];
/** On for a new company (and the column's default): Secular / US and Jewish; other religious holidays off. */
export const DEFAULT_HOLIDAY_SETS: readonly HolidaySet[] = ["secular", "jewish"];
export const HOLIDAY_SET_LABELS: Readonly<Record<HolidaySet, string>> = {
  secular: "Secular / US holidays",
  jewish: "Jewish holidays",
  other_religious: "Christian / other religious holidays",
};

export function isHolidaySet(value: unknown): value is HolidaySet {
  return typeof value === "string" && (HOLIDAY_SETS as readonly string[]).includes(value);
}

/** The sets in a stored or sent value, in HOLIDAY_SETS order (unknown and repeated values dropped). */
export function normalizeHolidaySets(value: unknown): HolidaySet[] {
  const given = Array.isArray(value) ? value : [];
  return HOLIDAY_SETS.filter((set) => given.includes(set));
}

export interface BuiltinDate {
  key: BuiltinDateKey;
  name: string;
  /** The set it belongs to: it counts only while that set is on. */
  set: HolidaySet;
  /** Shown under the name (e.g. that a Jewish holiday starts at sundown the evening before). */
  note: string | null;
  /** Its date in a Gregorian year. */
  on: (year: number) => CalendarDate;
}

const SUNDOWN = "Starts at sundown the evening before.";
const ISRAEL = "Israel. Starts at sundown the evening before.";

/**
 * The built-in dates, in calendar order. The latest migration's builtin_key check
 * (20261220000100_kudos_scheduled_announcements.sql) lists the same keys.
 */
export const BUILTIN_DATES: readonly BuiltinDate[] = [
  { key: "new_years_day", name: "New Year's Day", set: "secular", note: null, on: fixed(1, 1) },
  { key: "tu_bishvat", name: "Tu BiShvat", set: "jewish", note: SUNDOWN, on: tuBishvat },
  { key: "valentines_day", name: "Valentine's Day", set: "secular", note: null, on: fixed(2, 14) },
  { key: "purim", name: "Purim", set: "jewish", note: SUNDOWN, on: purim },
  { key: "st_patricks_day", name: "St. Patrick's Day", set: "other_religious", note: null, on: fixed(3, 17) },
  { key: "passover", name: "Passover (first day)", set: "jewish", note: SUNDOWN, on: passover },
  { key: "yom_hashoah", name: "Yom HaShoah (Holocaust Remembrance Day)", set: "jewish", note: ISRAEL, on: yomHashoah },
  { key: "yom_hazikaron", name: "Yom HaZikaron (Israel's Memorial Day)", set: "jewish", note: ISRAEL, on: yomHazikaron },
  { key: "yom_haatzmaut", name: "Yom HaAtzmaut (Israel's Independence Day)", set: "jewish", note: ISRAEL, on: yomHaatzmaut },
  { key: "lag_baomer", name: "Lag BaOmer", set: "jewish", note: SUNDOWN, on: lagBaomer },
  { key: "memorial_day", name: "Memorial Day", set: "secular", note: "US: the last Monday in May.", on: (y) => nthWeekday(y, 5, 1, -1) },
  { key: "shavuot", name: "Shavuot", set: "jewish", note: SUNDOWN, on: shavuot },
  { key: "independence_day", name: "Independence Day", set: "secular", note: "US.", on: fixed(7, 4) },
  { key: "tisha_bav", name: "Tisha B'Av", set: "jewish", note: `A fast day. ${SUNDOWN}`, on: tishaBav },
  { key: "labor_day", name: "Labor Day", set: "secular", note: "US: the first Monday in September.", on: (y) => nthWeekday(y, 9, 1, 1) },
  { key: "rosh_hashanah", name: "Rosh Hashanah", set: "jewish", note: SUNDOWN, on: roshHashanah },
  { key: "yom_kippur", name: "Yom Kippur", set: "jewish", note: SUNDOWN, on: yomKippur },
  { key: "sukkot", name: "Sukkot (first day)", set: "jewish", note: SUNDOWN, on: sukkot },
  { key: "shemini_atzeret", name: "Shemini Atzeret / Simchat Torah", set: "jewish", note: `${SUNDOWN} Outside Israel, Simchat Torah is the next day.`, on: sheminiAtzeret },
  { key: "halloween", name: "Halloween", set: "secular", note: null, on: fixed(10, 31) },
  { key: "thanksgiving", name: "Thanksgiving", set: "secular", note: "US: the fourth Thursday in November.", on: (y) => nthWeekday(y, 11, 4, 4) },
  { key: "hanukkah", name: "Hanukkah (first day)", set: "jewish", note: SUNDOWN, on: hanukkah },
  { key: "christmas_eve", name: "Christmas Eve", set: "other_religious", note: null, on: fixed(12, 24) },
  { key: "christmas_day", name: "Christmas Day", set: "other_religious", note: null, on: fixed(12, 25) },
  { key: "new_years_eve", name: "New Year's Eve", set: "secular", note: null, on: fixed(12, 31) },
];

export const BUILTIN_KEYS: readonly BuiltinDateKey[] = BUILTIN_DATES.map((d) => d.key);

export function isBuiltinKey(value: unknown): value is BuiltinDateKey {
  return typeof value === "string" && (BUILTIN_KEYS as readonly string[]).includes(value);
}

export function builtinDate(key: BuiltinDateKey): BuiltinDate {
  return BUILTIN_DATES.find((d) => d.key === key)!;
}

/** What the custom date form saves. */
export interface SpecialDateInput {
  name: string;
  month: number;
  day: number;
  /** Repeats every year (then no year); otherwise once, in `year`. */
  recurringYearly: boolean;
  year: number | null;
  note: string | null;
}

const charLength = (text: string) => [...text].length;
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Why the table would refuse this custom date (the form's words), or null. */
export function checkSpecialDate(input: SpecialDateInput): string | null {
  const name = input.name.trim();
  if (charLength(name) < 1 || charLength(name) > MAX_SPECIAL_DATE_NAME) return `Give the date a name (up to ${MAX_SPECIAL_DATE_NAME} characters)`;
  if (input.note !== null && charLength(input.note) > MAX_SPECIAL_DATE_NOTE) return `Keep the note to ${MAX_SPECIAL_DATE_NOTE} characters`;
  if (!Number.isInteger(input.month) || input.month < 1 || input.month > 12) return "Pick a month";
  if (!Number.isInteger(input.day) || input.day < 1 || input.day > (DAYS_IN_MONTH[input.month - 1] ?? 0)) return "That day isn't in that month";
  if (input.recurringYearly) {
    if (input.year !== null) return "A date that repeats every year has no year";
    return null;
  }
  if (input.year === null || !Number.isInteger(input.year) || input.year < 2000 || input.year > 2100) return "Give the year (2000 to 2100), or tick Repeats every year";
  if (input.month === 2 && input.day === 29 && !isLeapYear(input.year)) return `${input.year} has no February 29`;
  return null;
}

/** One date on the upcoming list. */
export interface UpcomingSpecialDate {
  /** "builtin:<key>" or "custom:<id>". */
  ref: string;
  name: string;
  /** The day it falls on next (Feb 29 repeats on Feb 28 in other years). */
  date: CalendarDate;
  /** Days from today (0 = today). */
  inDays: number;
  builtin: boolean;
  builtinKey: BuiltinDateKey | null;
  /** A built-in's holiday set (null for a custom date). */
  holidaySet: HolidaySet | null;
  customId: string | null;
  recurringYearly: boolean;
  note: string | null;
}

const daysBetween = (from: CalendarDate, to: CalendarDate) =>
  Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / 86_400_000);
const notBefore = (a: CalendarDate, b: CalendarDate) => daysBetween(b, a) >= 0;

/** The next time a built-in comes round, today included. */
export function nextBuiltin(key: BuiltinDateKey, today: CalendarDate): CalendarDate {
  const b = builtinDate(key);
  const thisYear = b.on(today.year);
  return notBefore(thisYear, today) ? thisYear : b.on(today.year + 1);
}

/** The next time a custom date comes round, today included; null for a one-off that's past. */
export function nextCustom(d: Pick<SpecialDate, "month" | "day" | "year" | "recurringYearly">, today: CalendarDate): CalendarDate | null {
  if (d.month === null || d.day === null) return null;
  if (!d.recurringYearly) {
    if (d.year === null) return null;
    const once = { year: d.year, month: d.month, day: d.day };
    return notBefore(once, today) ? once : null;
  }
  for (const year of [today.year, today.year + 1]) {
    const observed = observedDay(d.month, d.day, year);
    const date = { year, ...observed };
    if (notBefore(date, today)) return date;
  }
  return null;
}

/** Built-ins of these sets count (null: every built-in, for the admin page, which labels the ones whose set is off). */
type SetFilter = readonly HolidaySet[] | null;

function listDates(input: { today: CalendarDate; saved: readonly SpecialDate[]; sets: SetFilter; includeHidden?: boolean; last: CalendarDate | null }): UpcomingSpecialDate[] {
  const hidden = new Set(input.saved.filter((s) => s.builtinKey && s.hidden).map((s) => s.builtinKey!));
  const inWindow = (date: CalendarDate) => input.last === null || notBefore(input.last, date);
  const out: UpcomingSpecialDate[] = [];
  for (const b of BUILTIN_DATES) {
    if (input.sets !== null && !input.sets.includes(b.set)) continue;
    if (hidden.has(b.key) && !input.includeHidden) continue;
    const date = nextBuiltin(b.key, input.today);
    if (!inWindow(date)) continue;
    out.push({ ref: `builtin:${b.key}`, name: b.name, date, inDays: daysBetween(input.today, date), builtin: true, builtinKey: b.key, holidaySet: b.set, customId: null, recurringYearly: true, note: b.note });
  }
  for (const s of input.saved) {
    if (s.builtinKey) continue;
    const date = nextCustom(s, input.today);
    if (!date || !inWindow(date)) continue;
    out.push({ ref: `custom:${s.id}`, name: s.name, date, inDays: daysBetween(input.today, date), builtin: false, builtinKey: null, holidaySet: null, customId: s.id, recurringYearly: s.recurringYearly, note: s.note });
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
}

/**
 * Every date that counts from today for `days` days (today included), soonest first, then by name:
 * built-ins whose holiday set is on (`sets`, settings.holiday_sets) and that an admin didn't hide,
 * and every custom date. `includeHidden`: also hidden built-ins (still only from sets that are on).
 * The bot never sees hidden ones or ones whose set is off.
 */
export function upcomingSpecialDates(input: { today: CalendarDate; days: number; saved: readonly SpecialDate[]; sets: readonly HolidaySet[]; includeHidden?: boolean }): UpcomingSpecialDate[] {
  const days = Math.max(0, Math.min(MAX_DAYS_AHEAD, Math.floor(input.days)));
  if (days === 0) return [];
  return listDates({ today: input.today, saved: input.saved, sets: normalizeHolidaySets(input.sets), includeHidden: input.includeHidden, last: addDays(input.today, days - 1) });
}

/**
 * Every built-in (hidden ones and ones whose set is off too, so the page can say why and turn them
 * back on) and every custom date still to come, each at its next occurrence, soonest first: the
 * admin page's list.
 */
export function everySpecialDate(input: { today: CalendarDate; saved: readonly SpecialDate[] }): UpcomingSpecialDate[] {
  return listDates({ today: input.today, saved: input.saved, sets: null, includeHidden: true, last: null });
}

/** "2026-12-25" for a list or the bot. */
export const isoOf = (d: CalendarDate) => toIsoDate(d);
