/**
 * When survey rounds open, remind and close (pure; the cron and a launch both use it). Dates are
 * local to KUDOS_TIMEZONE.
 *
 * - custom: one round ("once"), at opensAt (or as soon as it's launched).
 * - pulse: one round per period ("2026-12" / "2026-Q4"), from the period's day on; only the
 *   current period, never a missed one.
 * - onboarding: one round per person ("p:<id>:d30"), on start date + N days, for people who
 *   started on or after the day the survey went live (never back-filled), up to a few days late if
 *   a run was missed.
 * - A reminder goes once, in the run about a day before the round closes; a round closes at closesAt.
 */
import type { CelebrationDate, OnboardingDay, PulseCadence, Survey, SurveyRound } from "@/lib/domain/types";
import { addDays, toIsoDate, zonedDate, type CalendarDate } from "@/lib/time/zoned";

/** The run that's within this long of the close sends the reminder (the daily run a day before, whatever its minute). */
export const REMINDER_LEAD_MS = 36 * 60 * 60 * 1000;
/** …but only once the round has been open this long (a 1-day round never gets its reminder with its invite). */
export const REMINDER_MIN_OPEN_MS = 12 * 60 * 60 * 1000;
/** A missed run still opens an onboarding check-in up to this many days after it was due. */
export const ONBOARDING_GRACE_DAYS = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

const before = (a: CalendarDate, b: CalendarDate) => toIsoDate(a) < toIsoDate(b);

export interface PulsePeriod {
  /** "2026-12" or "2026-Q4". */
  key: string;
  /** The local day the period's round opens. */
  opensOn: CalendarDate;
}

/** The pulse period containing `now` (monthly, or the calendar quarter). */
export function pulsePeriod(now: Date, timeZone: string, cadence: PulseCadence, day: number): PulsePeriod {
  const today = zonedDate(now, timeZone);
  if (cadence === "monthly") {
    return { key: `${today.year}-${String(today.month).padStart(2, "0")}`, opensOn: { year: today.year, month: today.month, day } };
  }
  const quarter = Math.floor((today.month - 1) / 3) + 1;
  return { key: `${today.year}-Q${quarter}`, opensOn: { year: today.year, month: (quarter - 1) * 3 + 1, day } };
}

export function onboardingRoundKey(personId: string, day: OnboardingDay): string {
  return `p:${personId}:d${day}`;
}

/** Someone's start date: their work anniversary (its year is required). */
export function startDates(celebrations: readonly CelebrationDate[]): Map<string, CalendarDate> {
  const out = new Map<string, CalendarDate>();
  for (const c of celebrations) {
    if (c.kind === "work_anniversary" && c.year !== null) out.set(c.personId, { year: c.year, month: c.month, day: c.day });
  }
  return out;
}

/**
 * Is today the day (or within the grace days after it) for this person's check-in? Only for people
 * who started on or after `liveOn` (the day the survey went live): never back-filled.
 */
export function onboardingDue(input: { start: CalendarDate; day: OnboardingDay; liveOn: CalendarDate; today: CalendarDate }): boolean {
  if (before(input.start, input.liveOn)) return false;
  const due = addDays(input.start, input.day);
  return !before(input.today, due) && !before(addDays(due, ONBOARDING_GRACE_DAYS), input.today);
}

/** A round that would open now: its key and, for onboarding, its person. */
export interface DueRound {
  roundKey: string;
  personId: string | null;
}

/**
 * The rounds of a live survey that should be open by `now` and aren't yet. `existingKeys`: the
 * survey's rounds so far; `starts`: start dates by person; `eligible`: who may be asked (counted
 * teammates in the audience).
 */
export function dueRounds(input: {
  survey: Pick<Survey, "kind" | "status" | "opensAt" | "cadence" | "cadenceDay" | "onboardingDay" | "launchedAt">;
  existingKeys: ReadonlySet<string>;
  now: Date;
  timeZone: string;
  starts?: ReadonlyMap<string, CalendarDate>;
  eligible?: ReadonlySet<string>;
}): DueRound[] {
  const { survey, now, timeZone } = input;
  if (survey.status !== "live" || !survey.launchedAt) return [];
  if (survey.kind === "custom") {
    if (input.existingKeys.has("once")) return [];
    return survey.opensAt === null || now >= survey.opensAt ? [{ roundKey: "once", personId: null }] : [];
  }
  if (survey.kind === "pulse") {
    if (!survey.cadence || !survey.cadenceDay) return [];
    const period = pulsePeriod(now, timeZone, survey.cadence, survey.cadenceDay);
    if (input.existingKeys.has(period.key)) return [];
    // The first round opens at launch, whatever the day; later ones on their day.
    const first = input.existingKeys.size === 0;
    return first || !before(zonedDate(now, timeZone), period.opensOn) ? [{ roundKey: period.key, personId: null }] : [];
  }
  const day = survey.onboardingDay;
  if (!day) return [];
  const today = zonedDate(now, timeZone);
  const liveOn = zonedDate(survey.launchedAt, timeZone);
  const out: DueRound[] = [];
  for (const [personId, start] of input.starts ?? []) {
    if (input.eligible && !input.eligible.has(personId)) continue;
    const key = onboardingRoundKey(personId, day);
    if (input.existingKeys.has(key)) continue;
    if (onboardingDue({ start, day, liveOn, today })) out.push({ roundKey: key, personId });
  }
  return out.sort((a, b) => a.roundKey.localeCompare(b.roundKey));
}

/** A new round's window: from now for `closeAfterDays` days. */
export function roundWindow(now: Date, closeAfterDays: number): { opensAt: Date; closesAt: Date } {
  return { opensAt: now, closesAt: new Date(now.getTime() + closeAfterDays * DAY_MS) };
}

/** Open: started, not closed and not past its close. */
export function isRoundOpen(round: Pick<SurveyRound, "opensAt" | "closesAt" | "closedAt">, now: Date): boolean {
  return round.closedAt === null && now >= round.opensAt && now < round.closesAt;
}

/** The reminder is due: open for at least REMINDER_MIN_OPEN_MS, not reminded yet, and within REMINDER_LEAD_MS of the close. */
export function reminderDue(round: Pick<SurveyRound, "opensAt" | "closesAt" | "closedAt" | "remindedAt">, now: Date): boolean {
  return (
    isRoundOpen(round, now) &&
    round.remindedAt === null &&
    now.getTime() - round.opensAt.getTime() >= REMINDER_MIN_OPEN_MS &&
    round.closesAt.getTime() - now.getTime() <= REMINDER_LEAD_MS
  );
}

/** Past its close and not marked closed yet. */
export function closeDue(round: Pick<SurveyRound, "closesAt" | "closedAt">, now: Date): boolean {
  return round.closedAt === null && now >= round.closesAt;
}
