/**
 * Spot awards, as pure rules: budget windows per period (in KUDOS_TIMEZONE, the same windows as
 * giving allowances; kudos_award_period_start() in Postgres mirrors awardWindow()), what's left
 * this period, who may give, and the checks kudos_save_award() / kudos_give_award() make, so the
 * forms can say what's wrong before anything is sent. The database checks everything again, under
 * a lock on the award row.
 */
import type { Award, AwardPeriod, Person } from "@/lib/domain/types";
import { periodDates } from "@/lib/points/giving";
import { formatCalendarDate, startOfZonedDay, zonedDate, type CalendarDate } from "@/lib/time/zoned";
import { webEmoji } from "./emoji";

export const AWARD_PERIODS: readonly AwardPeriod[] = ["monthly", "quarterly", "yearly", "manual"];

export const AWARD_PERIOD_LABELS: Readonly<Record<AwardPeriod, string>> = {
  monthly: "Monthly (on the 1st)",
  quarterly: "Quarterly (Jan, Apr, Jul, Oct)",
  yearly: "Yearly (on Jan 1)",
  manual: "Manual (only when a super admin resets it)",
};

export const MAX_AWARD_NAME = 60;
export const MAX_AWARD_DESCRIPTION = 500;
export const MAX_AWARD_MESSAGE = 1000;
export const MAX_AWARD_POINTS = 100_000;
export const MAX_AWARD_BUDGET = 1000;
/** The trophy shown when an award has no emoji of its own. */
export const DEFAULT_AWARD_EMOJI = ":trophy:";

export function isAwardPeriod(value: unknown): value is AwardPeriod {
  return typeof value === "string" && (AWARD_PERIODS as readonly string[]).includes(value);
}

/** "this quarter" (matches the database's refusal message). */
export function awardPeriodPhrase(period: AwardPeriod): string {
  return { monthly: "this month", quarterly: "this quarter", yearly: "this year", manual: "until it's reset" }[period];
}

export interface AwardWindow {
  /** Grants at or after this count against the budget (null = since the beginning: manual, never reset). */
  start: Date | null;
  /** When it resets on its own (null = manual). */
  end: Date | null;
  /** The local date of that reset ("resets on Jan 1"). */
  resetsOn: CalendarDate | null;
}

/** The budget window containing `now`. Mirrors kudos_award_period_start(). */
export function awardWindow(now: Date, timeZone: string, period: AwardPeriod, resetAt: Date | null = null): AwardWindow {
  if (period === "manual") return { start: resetAt, end: null, resetsOn: null };
  if (period === "yearly") {
    const today = zonedDate(now, timeZone);
    const startDate = { year: today.year, month: 1, day: 1 };
    const next = { year: today.year + 1, month: 1, day: 1 };
    return { start: startOfZonedDay(startDate, timeZone), end: startOfZonedDay(next, timeZone), resetsOn: next };
  }
  const dates = periodDates(now, timeZone, period);
  return {
    start: dates.startDate ? startOfZonedDay(dates.startDate, timeZone) : null,
    end: dates.nextStartDate ? startOfZonedDay(dates.nextStartDate, timeZone) : null,
    resetsOn: dates.nextStartDate,
  };
}

/** Grants that count against the budget now (given at or after the window's start). */
export function usedInWindow(grants: readonly { createdAt: Date }[], window: Pick<AwardWindow, "start">): number {
  return window.start ? grants.filter((g) => g.createdAt >= window.start!).length : grants.length;
}

/** How many more can be given this period (null = no limit). */
export function budgetLeft(award: Pick<Award, "budgetCount">, used: number): number | null {
  return award.budgetCount === null ? null : Math.max(0, award.budgetCount - used);
}

/** "3 of 4 left this quarter", "None left this quarter (resets Jan 1)", "No limit". */
export function budgetLine(award: Pick<Award, "budgetCount" | "period">, used: number, window?: Pick<AwardWindow, "resetsOn">): string {
  const left = budgetLeft(award, used);
  if (left === null) return "No limit";
  const phrase = award.period === "manual" ? "until a super admin resets it" : awardPeriodPhrase(award.period);
  if (left === 0) {
    const reset = window?.resetsOn ? ` (resets ${formatCalendarDate(window.resetsOn)})` : "";
    return award.period === "manual" ? `None left ${phrase}` : `None left ${phrase}${reset}`;
  }
  return `${left.toLocaleString("en-US")} of ${award.budgetCount!.toLocaleString("en-US")} left ${phrase}`;
}

/** The award's label on the site, with its emoji: "⭐ Culture Champion" (webEmoji()). */
export function awardLabel(award: Pick<Award, "name" | "emoji">): string {
  return `${webEmoji(award)} ${award.name}`;
}

/** An award can be given now: active and not archived. */
export function isGivable(award: Pick<Award, "active" | "archivedAt">): boolean {
  return award.active && award.archivedAt === null;
}

/**
 * Who may give this award: an admin, super admin or owner (`isAdmin`, from isKudosAdminPerson())
 * can give any active award; anyone else only the ones they were delegated. Mirrors
 * kudos_give_award().
 */
export function canGiveAward(award: Pick<Award, "giverIds" | "active" | "archivedAt">, personId: string, isAdmin: boolean): boolean {
  return isGivable(award) && (isAdmin || award.giverIds.includes(personId));
}

/** The active awards this person may give, in admin order. */
export function givableAwards<A extends Pick<Award, "giverIds" | "active" | "archivedAt" | "sortOrder" | "name">>(awards: readonly A[], personId: string, isAdmin: boolean): A[] {
  return awards.filter((a) => canGiveAward(a, personId, isAdmin)).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/** A counted teammate: active, not a guest, not a bot (the database's kudos_is_counted()). */
export function isCountedPerson(p: Pick<Person, "isActive" | "isBot" | "isGuest"> | null | undefined): boolean {
  return Boolean(p && p.isActive && !p.isBot && !p.isGuest);
}

/** What the award editor saves (kudos_save_award()). */
export interface AwardInput {
  name: string;
  emoji: string;
  description: string;
  points: number;
  budgetCount: number | null;
  period: AwardPeriod;
  active: boolean;
  /** Left out = keep the givers. */
  giverIds?: string[];
  /** Admin email (new awards). */
  actor?: string;
}

const charLength = (text: string) => [...text].length;

/** Why kudos_save_award() would refuse this input (the same words), or null. */
export function awardProblem(input: AwardInput): string | null {
  const name = input.name.trim();
  if (charLength(name) < 1 || charLength(name) > MAX_AWARD_NAME) return "Give the award a name (up to 60 characters)";
  if (charLength(input.description) > MAX_AWARD_DESCRIPTION) return "Keep the description to 500 characters";
  if (charLength(input.emoji.trim()) > 40) return "The emoji is too long";
  if (!Number.isInteger(input.points) || input.points < 0 || input.points > MAX_AWARD_POINTS) return "Points are a whole number from 0 to 100,000 (0 = recognition only)";
  if (input.budgetCount !== null && (!Number.isInteger(input.budgetCount) || input.budgetCount < 1 || input.budgetCount > MAX_AWARD_BUDGET)) {
    return "The budget is a whole number of awards from 1 to 1,000 per period (or no limit)";
  }
  if (!isAwardPeriod(input.period)) return "Pick how often the budget resets: monthly, quarterly, yearly or manual";
  if (input.giverIds && input.giverIds.length > 1000) return "Pick at most 1,000 givers";
  return null;
}

/** Why kudos_give_award() would refuse the message, or null (the same words). */
export function awardMessageProblem(message: string): string | null {
  const text = message.trim();
  if (charLength(text) < 1 || charLength(text) > MAX_AWARD_MESSAGE) return "Say why they're getting it (up to 1,000 characters)";
  return null;
}

export interface PeriodCount {
  /** The period's first moment (null: a manual budget before any reset). */
  start: Date | null;
  /** When the next one starts (null: the current manual period). */
  end: Date | null;
  given: number;
}

/**
 * Grants per budget period, newest period first (the current one first, even with none given),
 * for the award's budget view. Periods follow the award's period setting now.
 */
export function grantsByPeriod(
  grants: readonly { createdAt: Date }[],
  award: Pick<Award, "period" | "budgetResetAt">,
  timeZone: string,
  now: Date,
  limit = 6,
): PeriodCount[] {
  if (award.period === "manual") {
    const reset = award.budgetResetAt;
    const current = grants.filter((g) => !reset || g.createdAt >= reset).length;
    const out: PeriodCount[] = [{ start: reset, end: null, given: current }];
    if (reset) out.push({ start: null, end: reset, given: grants.length - current });
    return out;
  }
  const counts = new Map<number, PeriodCount>();
  const current = awardWindow(now, timeZone, award.period);
  counts.set(current.start!.getTime(), { start: current.start, end: current.end, given: 0 });
  for (const g of grants) {
    const w = awardWindow(g.createdAt, timeZone, award.period);
    const k = w.start!.getTime();
    const row = counts.get(k) ?? { start: w.start, end: w.end, given: 0 };
    row.given += 1;
    counts.set(k, row);
  }
  return [...counts.values()].sort((a, b) => b.start!.getTime() - a.start!.getTime()).slice(0, limit);
}

/** Points words for an award, or null with points off or none (no points lines anywhere then). */
export function awardPointsLine(points: number, pointsEnabled: boolean): string | null {
  if (!pointsEnabled || points <= 0) return null;
  return `${points.toLocaleString("en-US")} ${points === 1 ? "point" : "points"}`;
}
