import type { CelebrationDate, CelebrationKind } from "@/lib/domain/types";
import { isLeapYear, type CalendarDate } from "@/lib/time/zoned";

export interface CelebrationMatch {
  personId: string;
  kind: CelebrationKind;
  /** Completed years, for work anniversaries. */
  years: number | null;
}

/** The day a month/day is celebrated in `year`: Feb 29 falls back to Feb 28 in non-leap years. */
export function observedDay(month: number, day: number, year: number): { month: number; day: number } {
  if (month === 2 && day === 29 && !isLeapYear(year)) return { month: 2, day: 28 };
  return { month, day };
}

/** Birthdays and work anniversaries (1 year or more) that fall on `date`. */
export function celebrationsOn(date: CalendarDate, dates: CelebrationDate[]): CelebrationMatch[] {
  const matches: CelebrationMatch[] = [];
  for (const c of dates) {
    const observed = observedDay(c.month, c.day, date.year);
    if (observed.month !== date.month || observed.day !== date.day) continue;
    if (c.kind === "birthday") {
      matches.push({ personId: c.personId, kind: "birthday", years: null });
    } else if (c.year !== null && date.year - c.year >= 1) {
      matches.push({ personId: c.personId, kind: "work_anniversary", years: date.year - c.year });
    }
  }
  return matches;
}
