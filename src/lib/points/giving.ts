/**
 * Who can give points, how many, and when their allowance resets. Pure, like math.ts: the
 * company defaults live in Settings, a person's overrides in people_giving_settings, and the
 * Postgres function create_kudos_with_points() applies the same rules (points_period_start()
 * mirrors allowanceWindow() below; a PGlite test checks they agree).
 *
 * Effective setting = the person's own value ?? the company default. A window starts at the
 * latest of: the start of the current reset period (in the company time zone), the person's
 * last "reset now", and the company-wide "reset allowances now". Unused points never roll over.
 * A super admin (their row's flag) gives without any allowance or window.
 */
import type { AllowancePeriod, Person, PersonGiving, Settings } from "@/lib/domain/types";
import { weekContaining } from "@/lib/recap/week";
import { addDays, formatCalendarDate, startOfZonedDay, zonedDate, type CalendarDate } from "@/lib/time/zoned";

export const ALLOWANCE_PERIODS: readonly AllowancePeriod[] = ["weekly", "biweekly", "monthly", "quarterly", "manual"];

/** Biweekly periods are two-week blocks counted from this Sunday (weeks start on Sunday). */
export const BIWEEKLY_EPOCH: CalendarDate = { year: 2026, month: 1, day: 4 };

export const PERIOD_LABELS: Readonly<Record<AllowancePeriod, string>> = {
  weekly: "Weekly (Sunday to Saturday)",
  biweekly: "Every two weeks",
  monthly: "Monthly (on the 1st)",
  quarterly: "Quarterly (Jan, Apr, Jul, Oct)",
  manual: "Manual (only when an admin resets it)",
};

/** Short names for tables and placeholders. */
export const PERIOD_NAMES: Readonly<Record<AllowancePeriod, string>> = {
  weekly: "Weekly",
  biweekly: "Every two weeks",
  monthly: "Monthly",
  quarterly: "Quarterly",
  manual: "Manual",
};

/** "this month" (matches points_period_phrase() in Postgres). */
export function periodPhrase(period: AllowancePeriod): string {
  const phrases: Record<AllowancePeriod, string> = {
    weekly: "this week",
    biweekly: "this two-week period",
    monthly: "this month",
    quarterly: "this quarter",
    manual: "since the last reset",
  };
  return phrases[period];
}

/** "Dec 1", or null for a manual allowance (it only resets when an admin resets it). */
export function resetDateText(resetsOn: CalendarDate | null): string | null {
  return resetsOn ? formatCalendarDate(resetsOn) : null;
}

export function isAllowancePeriod(value: unknown): value is AllowancePeriod {
  return typeof value === "string" && (ALLOWANCE_PERIODS as readonly string[]).includes(value);
}

export type GivingDefaults = Pick<Settings, "givingEnabledDefault" | "monthlyAllowance" | "allowancePeriod" | "allowanceResetAt">;

export interface EffectiveGiving {
  /** Always true for a super admin. */
  canGive: boolean;
  /**
   * A super admin: any number of points, no allowance and no reset period. `allowance` and
   * `period` below are what applies again if the flag is turned off.
   */
  unlimited: boolean;
  /** Points per period. */
  allowance: number;
  period: AllowancePeriod;
  /** Latest reset (the person's or everyone's), or null. */
  resetAt: Date | null;
  /** Which values are the person's own rather than the company default. */
  own: { canGive: boolean; allowance: boolean; period: boolean };
}

const later = (a: Date | null | undefined, b: Date | null | undefined): Date | null => {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
};

/**
 * A missing company default means the documented default (giving on, monthly), never "off":
 * giving is only off when someone turned it off (the person's row or the company switch).
 * Before this, an undefined default (a points config read from a points_config() that didn't
 * return the giving columns) turned giving off for everyone without a row.
 */
export function effectiveGiving(defaults: GivingDefaults, override: PersonGiving | null | undefined): EffectiveGiving {
  const unlimited = override?.isSuperAdmin === true;
  return {
    canGive: unlimited || (override?.canGive ?? defaults.givingEnabledDefault !== false),
    unlimited,
    allowance: override?.allowance ?? defaults.monthlyAllowance,
    period: override?.resetPeriod ?? (isAllowancePeriod(defaults.allowancePeriod) ? defaults.allowancePeriod : "monthly"),
    resetAt: later(override?.manualResetAt, defaults.allowanceResetAt),
    own: {
      canGive: override?.canGive !== null && override?.canGive !== undefined,
      allowance: override?.allowance !== null && override?.allowance !== undefined,
      period: override?.resetPeriod !== null && override?.resetPeriod !== undefined,
    },
  };
}

/** The company defaults as an "effective" setting (Phase 2 callers that pass a plain amount). */
export function monthlyGiving(allowance: number): EffectiveGiving {
  return { canGive: true, unlimited: false, allowance, period: "monthly", resetAt: null, own: { canGive: false, allowance: false, period: false } };
}

/** The giving line for a super admin, everywhere it's shown (Slack form and balance, the site). */
export const UNLIMITED_GIVING_TEXT = "Unlimited points to give";

/** The help line next to the Super admin switch and on their Admin > Points row. */
export const SUPER_ADMIN_HELP = "Can give any number of points. No allowance or reset period applies.";

/**
 * Whether someone's super admin flag counts: it's on and they're an active teammate, not a guest
 * or a bot. Mirrors is_admin() and create_kudos_with_points() in Postgres.
 */
export function isSuperAdmin(
  person: Pick<Person, "isActive" | "isBot" | "isGuest"> | null | undefined,
  giving: Pick<PersonGiving, "isSuperAdmin"> | null | undefined,
): boolean {
  return Boolean(person && giving?.isSuperAdmin === true && person.isActive && !person.isBot && !person.isGuest);
}

/**
 * Their giving row with the super admin flag read as off when it doesn't count (isSuperAdmin():
 * they left, or are a guest or a bot), as the database does. Use it before effectiveGiving()
 * wherever the person is known, so "Unlimited" is never shown to someone the database holds to
 * the normal rules.
 */
export function countedGiving(
  person: Pick<Person, "isActive" | "isBot" | "isGuest"> | null | undefined,
  own: PersonGiving | null | undefined,
): PersonGiving | null {
  if (!own) return null;
  return own.isSuperAdmin && !isSuperAdmin(person, own) ? { ...own, isSuperAdmin: false } : own;
}

function daysFrom(from: CalendarDate, to: CalendarDate): number {
  return Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / 86_400_000);
}

/** The local start date of the period containing `now`, and of the next one (null for manual). */
export function periodDates(now: Date, timeZone: string, period: AllowancePeriod): { startDate: CalendarDate | null; nextStartDate: CalendarDate | null } {
  if (period === "manual") return { startDate: null, nextStartDate: null };
  if (period === "weekly") {
    const w = weekContaining(now, timeZone);
    return { startDate: w.startDate, nextStartDate: addDays(w.startDate, 7) };
  }
  const today = zonedDate(now, timeZone);
  if (period === "biweekly") {
    const offset = ((daysFrom(BIWEEKLY_EPOCH, today) % 14) + 14) % 14;
    const startDate = addDays(today, -offset);
    return { startDate, nextStartDate: addDays(startDate, 14) };
  }
  // Monthly (same as monthWindow() in math.ts) or quarterly: calendar months from the 1st.
  const months = period === "monthly" ? 1 : 3;
  const firstMonth = Math.floor((today.month - 1) / months) * months + 1;
  const startDate = { year: today.year, month: firstMonth, day: 1 };
  const nextStartDate =
    firstMonth + months > 12 ? { year: today.year + 1, month: 1, day: 1 } : { year: today.year, month: firstMonth + months, day: 1 };
  return { startDate, nextStartDate };
}

export interface AllowanceWindow {
  period: AllowancePeriod;
  /** Gives at or after this count (null = since the beginning: manual, never reset). */
  start: Date | null;
  /** When it resets on its own (null = manual). */
  end: Date | null;
  /** Local date of that reset, for "resets on Nov 17". */
  resetsOn: CalendarDate | null;
}

/** The allowance window containing `now` for `period`, after any reset. */
export function allowanceWindow(now: Date, timeZone: string, period: AllowancePeriod, resetAt: Date | null = null): AllowanceWindow {
  const dates = periodDates(now, timeZone, period);
  let start = dates.startDate ? startOfZonedDay(dates.startDate, timeZone) : null;
  if (resetAt && (!start || resetAt > start)) start = resetAt;
  return {
    period,
    start,
    end: dates.nextStartDate ? startOfZonedDay(dates.nextStartDate, timeZone) : null,
    resetsOn: dates.nextStartDate,
  };
}
