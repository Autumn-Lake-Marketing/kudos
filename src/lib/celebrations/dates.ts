import type { CelebrationDate } from "@/lib/domain/types";
import { parseIsoDate, type CalendarDate } from "@/lib/time/zoned";

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Birthday as MM-DD (or YYYY-MM-DD; the year is ignored, we only keep month and day). */
export function parseBirthday(text: string): Parsed<{ month: number; day: number }> {
  const t = text.trim();
  const full = parseIsoDate(t);
  if (full) return { ok: true, value: { month: full.month, day: full.day } };
  const m = /^(?:--)?(\d{1,2})-(\d{1,2})$/.exec(t);
  if (!m) return { ok: false, error: `Birthday "${t}" should look like MM-DD (e.g. 03-14) or YYYY-MM-DD.` };
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > (DAYS_IN_MONTH[month - 1] ?? 0)) {
    return { ok: false, error: `Birthday "${t}" isn't a real date.` };
  }
  return { ok: true, value: { month, day } };
}

/** Work start date as YYYY-MM-DD. */
export function parseStartDate(text: string): Parsed<CalendarDate> {
  const t = text.trim();
  const d = parseIsoDate(t);
  if (!d) return { ok: false, error: `Start date "${t}" should be a real date in YYYY-MM-DD format (e.g. 2021-06-01).` };
  if (d.year < 1900 || d.year > 2100) return { ok: false, error: `Start date "${t}" is out of range.` };
  return { ok: true, value: d };
}

export function birthdayDate(personId: string, b: { month: number; day: number }): CelebrationDate {
  return { personId, kind: "birthday", month: b.month, day: b.day, year: null };
}

export function anniversaryDate(personId: string, d: CalendarDate): CelebrationDate {
  return { personId, kind: "work_anniversary", month: d.month, day: d.day, year: d.year };
}

export function formatBirthday(c: Pick<CelebrationDate, "month" | "day">): string {
  return `${String(c.month).padStart(2, "0")}-${String(c.day).padStart(2, "0")}`;
}

export function formatStartDate(c: Pick<CelebrationDate, "month" | "day" | "year">): string {
  return `${c.year}-${formatBirthday(c)}`;
}
