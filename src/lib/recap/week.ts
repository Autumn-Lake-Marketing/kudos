import { WEEK_STARTS_ON } from "@/lib/config";
import { addDays, startOfZonedDay, toIsoDate, weekdayOf, zonedDate, type CalendarDate } from "@/lib/time/zoned";

export interface WeekWindow {
  /** First local day of the week. */
  startDate: CalendarDate;
  /** Last local day of the week (inclusive). */
  lastDate: CalendarDate;
  /** Instant the week starts (inclusive). */
  start: Date;
  /** Instant the next week starts (exclusive). */
  end: Date;
  /** YYYY-MM-DD of startDate, used as the idempotency key. */
  key: string;
  timeZone: string;
}

/** The local week (in `timeZone`) that contains `now`. */
export function weekContaining(now: Date, timeZone: string, weekStartsOn: number = WEEK_STARTS_ON): WeekWindow {
  const today = zonedDate(now, timeZone);
  const back = (weekdayOf(today) - weekStartsOn + 7) % 7;
  const startDate = addDays(today, -back);
  const nextStart = addDays(startDate, 7);
  return {
    startDate,
    lastDate: addDays(startDate, 6),
    start: startOfZonedDay(startDate, timeZone),
    end: startOfZonedDay(nextStart, timeZone),
    key: toIsoDate(startDate),
    timeZone,
  };
}

/** The most recent fully completed week before `now` — what the recap reports on. */
export function previousWeek(now: Date, timeZone: string, weekStartsOn: number = WEEK_STARTS_ON): WeekWindow {
  const current = weekContaining(now, timeZone, weekStartsOn);
  return weekContaining(new Date(current.start.getTime() - 1), timeZone, weekStartsOn);
}

export function isInWindow(date: Date, window: Pick<WeekWindow, "start" | "end">): boolean {
  return date >= window.start && date < window.end;
}
