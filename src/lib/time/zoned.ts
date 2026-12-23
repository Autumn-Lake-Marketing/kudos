/**
 * Small timezone helpers on top of Intl (no extra dependencies). Calendar dates are plain
 * { year, month, day } objects; instants are Dates.
 */

export interface CalendarDate {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
}

export interface ZonedParts extends CalendarDate {
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday */
  weekday: number;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Throws a RangeError for an unknown IANA timezone. */
export function assertTimezone(timeZone: string): void {
  formatter(timeZone);
}

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(date)) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ""),
  };
}

/** The calendar date it is in `timeZone` at `date`. */
export function zonedDate(date: Date, timeZone: string): CalendarDate {
  const { year, month, day } = zonedParts(date, timeZone);
  return { year, month, day };
}

function offsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The instant the given calendar day starts in `timeZone`. If local midnight is skipped by a
 * DST change, this is the first instant of that day.
 */
export function startOfZonedDay(d: CalendarDate, timeZone: string): Date {
  const guess = Date.UTC(d.year, d.month - 1, d.day);
  const first = offsetMs(new Date(guess), timeZone);
  let t = guess - first;
  const second = offsetMs(new Date(t), timeZone);
  if (second !== first) t = guess - second;
  return new Date(t);
}

export function addDays(d: CalendarDate, days: number): CalendarDate {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + days));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/** The same day `months` months later (or earlier), clamped to the month's last day (Aug 31 − 6 months = Feb 28). */
export function addMonths(d: CalendarDate, months: number): CalendarDate {
  const index = d.year * 12 + (d.month - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, day: Math.min(d.day, lastDay) };
}

/** 0 = Sunday … 6 = Saturday */
export function weekdayOf(d: CalendarDate): number {
  return new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function toIsoDate(d: CalendarDate): string {
  return `${String(d.year).padStart(4, "0")}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

export function parseIsoDate(text: string): CalendarDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const d = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  const check = addDays(d, 0);
  return check.year === d.year && check.month === d.month && check.day === d.day ? d : null;
}

export function formatCalendarDate(d: CalendarDate, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(Date.UTC(d.year, d.month - 1, d.day)));
}

/** A wall-clock time on a calendar day (24-hour). */
export interface WallTime extends CalendarDate {
  hour: number;
  minute: number;
}

/**
 * The instant a wall-clock time happens in `timeZone`. "skipped": that time doesn't exist that day
 * (the clocks go forward over it). A time that happens twice (the clocks go back) is the first of
 * the two, and `repeated` says so. Works for any offset change (DST or a zone's rule change) as long
 * as there's at most one within a day either side.
 */
export function zonedWallTimeToInstant(t: WallTime, timeZone: string): { ok: true; at: Date; repeated: boolean } | { ok: false; reason: "skipped" } {
  const wall = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute);
  const candidates = new Set<number>();
  for (const probe of [wall - 86_400_000, wall, wall + 86_400_000]) candidates.add(wall - offsetMs(new Date(probe), timeZone));
  const matches = [...candidates]
    .filter((ms) => {
      const p = zonedParts(new Date(ms), timeZone);
      return p.year === t.year && p.month === t.month && p.day === t.day && p.hour === t.hour && p.minute === t.minute;
    })
    .sort((a, b) => a - b);
  if (matches.length === 0) return { ok: false, reason: "skipped" };
  return { ok: true, at: new Date(matches[0]!), repeated: matches.length > 1 };
}
