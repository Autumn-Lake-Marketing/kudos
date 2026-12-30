import { weekContaining, type WeekWindow } from "@/lib/recap/week";
import { addMonths, startOfZonedDay, toIsoDate, zonedDate, type CalendarDate } from "@/lib/time/zoned";

/** Admin > Analytics time ranges, in people's words ("Last 6 months"), not week counts. */
export type RangeId = "4w" | "3m" | "6m" | "12m";

export interface AnalyticsRange {
  id: RangeId;
  /** "Last 6 months" */
  label: string;
  /** A span in whole weeks, counting the current one… */
  weeks?: number;
  /** …or in calendar months back from today. */
  months?: number;
}

export const RANGES: readonly AnalyticsRange[] = [
  { id: "4w", label: "Last 4 weeks", weeks: 4 },
  { id: "3m", label: "Last 3 months", months: 3 },
  { id: "6m", label: "Last 6 months", months: 6 },
  { id: "12m", label: "Last 12 months", months: 12 },
];

export const DEFAULT_RANGE: RangeId = "3m";

export function rangeById(id: RangeId): AnalyticsRange {
  return RANGES.find((r) => r.id === id)!;
}

/**
 * The range a URL asks for: `?range=6m`, or an old `?weeks=N` link mapped to the smallest range
 * that still covers N weeks (4 → 4w, 8 and 12 → 3m, 26 → 6m, more → 12m), so an old link never
 * shows less than it used to. Null when neither is usable.
 */
export function parseRange(params: { range?: string | string[] | null; weeks?: string | string[] | null }): RangeId | null {
  // A repeated param (?range=6m&range=3m) arrives as an array: the first one counts.
  const first = (value: string | string[] | null | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const range = first(params.range).trim().toLowerCase();
  const byId = RANGES.find((r) => r.id === range);
  if (byId) return byId.id;
  const weeksText = first(params.weeks).trim();
  const weeks = Number(weeksText);
  if (!weeksText || !Number.isInteger(weeks) || weeks <= 0) return null;
  if (weeks <= 4) return "4w";
  if (weeks <= 13) return "3m";
  if (weeks <= 26) return "6m";
  return "12m";
}

/**
 * The local weeks (Sunday to Saturday in `timeZone`) a range covers, oldest first, ending with
 * the week that contains `now`. Month ranges start with the week containing the same day N
 * calendar months ago (Nov 15 − 6 months = May 15, so from Sunday May 10), not a week count.
 */
export function rangeWeeks(id: RangeId, now: Date, timeZone: string): WeekWindow[] {
  const range = rangeById(id);
  const current = weekContaining(now, timeZone);
  const weeks: WeekWindow[] = [current];
  const previous = () => weekContaining(new Date(weeks[0]!.start.getTime() - 1), timeZone);
  if (range.weeks) {
    while (weeks.length < range.weeks) weeks.unshift(previous());
    return weeks;
  }
  const back = addMonths(zonedDate(now, timeZone), -(range.months ?? 0));
  const first = weekContaining(startOfZonedDay(back, timeZone), timeZone);
  while (weeks[0]!.start > first.start && weeks.length < 60) weeks.unshift(previous());
  return weeks;
}

/** "last-6-months" for file names. */
export function rangeSlug(id: RangeId): string {
  return rangeById(id).label.toLowerCase().replace(/\s+/g, "-");
}

/** `kudos-last-6-months-2026-11-15.csv`, or `kudos-2026-11-15.csv` for everything. */
export function kudosCsvFilename(id: RangeId | null, today: CalendarDate): string {
  return `kudos-${id ? `${rangeSlug(id)}-` : ""}${toIsoDate(today)}.csv`;
}
