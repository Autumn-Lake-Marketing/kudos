import { isCountedPerson } from "@/lib/awards/rules";
import type { CelebrationDate, CelebrationKind, CelebrationPrefs, Person } from "@/lib/domain/types";
import { addDays, type CalendarDate } from "@/lib/time/zoned";
import { celebrationsOn } from "./match";
import { isPosted, prefsOf } from "./prefs";

/** One birthday or work anniversary coming up. */
export interface UpcomingCelebration {
  /** The day it's celebrated (Feb 29 is Feb 28 in other years). */
  date: CalendarDate;
  personId: string;
  kind: CelebrationKind;
  /** Work anniversaries: the years it completes. Birthdays: always null (never an age). */
  years: number | null;
  /** False when the person turned this post off (shown greyed to admins as "not posted"). */
  posted: boolean;
}

/**
 * Celebrations from `today` for `days` days (today included), for counted teammates (active, not
 * guests or bots), soonest first, then birthdays before anniversaries, then by name.
 */
export function upcomingCelebrations(input: {
  today: CalendarDate;
  days: number;
  dates: readonly CelebrationDate[];
  people: readonly Person[];
  prefs: ReadonlyMap<string, CelebrationPrefs> | readonly CelebrationPrefs[];
}): UpcomingCelebration[] {
  const counted = new Map(input.people.filter((p) => isCountedPerson(p)).map((p) => [p.id, p]));
  const dates = input.dates.filter((d) => counted.has(d.personId));
  const out: UpcomingCelebration[] = [];
  const days = Math.max(0, Math.min(366, Math.floor(input.days)));
  for (let i = 0; i < days; i++) {
    const date = addDays(input.today, i);
    const matches = celebrationsOn(date, dates).sort(
      (a, b) => (a.kind === b.kind ? 0 : a.kind === "birthday" ? -1 : 1) || (counted.get(a.personId)?.displayName ?? "").localeCompare(counted.get(b.personId)?.displayName ?? ""),
    );
    for (const m of matches) {
      out.push({ date, personId: m.personId, kind: m.kind, years: m.kind === "birthday" ? null : m.years, posted: isPosted(prefsOf(input.prefs, m.personId), m.kind) });
    }
  }
  return out;
}
