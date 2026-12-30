import { WEEK_STARTS_ON } from "@/lib/config";
import type { Settings } from "@/lib/domain/types";
import { weekContaining, type WeekWindow } from "@/lib/recap/week";
import { addDays, toIsoDate, weekdayOf, zonedDate, type CalendarDate } from "@/lib/time/zoned";

/**
 * The weekly recognition reminder's schedule. The cron runs every day; it posts only on the
 * configured weekday in KUDOS_TIMEZONE, at most once per local week (Sunday to Saturday): the
 * week's start date is the run marker, claimed before posting and given back if posting fails.
 * Changing the weekday mid-week never sends a second reminder that week.
 */

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Thursday: the last day of a Sunday–Thursday work week. */
export const DEFAULT_REMINDER_WEEKDAY = 4;

/** A weekday from a form (0 = Sunday … 6 = Saturday), or null. */
export function parseWeekday(text: string | null | undefined): number | null {
  const t = (text ?? "").trim();
  if (!/^[0-6]$/.test(t)) return null;
  return Number(t);
}

/** Is today (in `timeZone`) the reminder's day? */
export function isReminderDay(now: Date, timeZone: string, weekday: number): boolean {
  return weekdayOf(zonedDate(now, timeZone)) === weekday;
}

/** The local week the reminder belongs to (its start date is the marker). */
export function reminderWeek(now: Date, timeZone: string): WeekWindow {
  return weekContaining(now, timeZone);
}

/**
 * The next day the cron will send it (today if today is the day and this week's reminder hasn't
 * gone yet), or null while it's off.
 */
export function nextReminderDate(
  now: Date,
  timeZone: string,
  settings: Pick<Settings, "kudosReminderEnabled" | "kudosReminderWeekday" | "lastKudosReminderWeekStart">,
): CalendarDate | null {
  if (!settings.kudosReminderEnabled) return null;
  const today = zonedDate(now, timeZone);
  const thisWeek = reminderWeek(now, timeZone).key;
  const sentThisWeek = settings.lastKudosReminderWeekStart === thisWeek;
  for (let i = 0; i < 14; i++) {
    const day = addDays(today, i);
    if (weekdayOf(day) !== settings.kudosReminderWeekday) continue;
    if (weekStartKey(day) === thisWeek && sentThisWeek) continue;
    return day;
  }
  return null;
}

/** The start date (YYYY-MM-DD) of the local week that contains `day`. */
function weekStartKey(day: CalendarDate): string {
  return toIsoDate(addDays(day, -((weekdayOf(day) - WEEK_STARTS_ON + 7) % 7)));
}
