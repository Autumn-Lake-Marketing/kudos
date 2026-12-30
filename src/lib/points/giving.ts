/**
 * Who can give points, how many, and when their allowance resets. Pure, like math.ts: the
 * company defaults live in Settings, a person's overrides in people_giving_settings, and the
 * Postgres function create_kudos_with_points() applies the same rules (points_period_start()
 * mirrors allowanceWindow() below; a PGlite test checks they agree).
 *
 * Effective setting = the person's own value ?? the company default. A window starts at the
 * latest of: the start of the current reset period (in the company time zone), the person's
 * last "reset now", and the company-wide "reset allowances now". Unused points never roll over.
 * A super admin (their row's role) gives without any allowance or window. With "Admin-only point
 * giving" (the company giving mode) a member can't give points at all; admins keep their own
 * rules and super admins stay unlimited.
 */
import type { AllowancePeriod, GivingMode, KudosRole, Person, PersonGiving, Settings } from "@/lib/domain/types";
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

export type GivingDefaults = Pick<Settings, "givingEnabledDefault" | "monthlyAllowance" | "allowancePeriod" | "allowanceResetAt"> & {
  /** The company giving mode; missing = "everyone" (today's behavior). */
  givingMode?: GivingMode;
};

export interface EffectiveGiving {
  /** Always true for a super admin; false for a member while admin-only point giving is on. */
  canGive: boolean;
  /**
   * A super admin: any number of points, no allowance and no reset period. `allowance` and
   * `period` below are what applies again if their role changes.
   */
  unlimited: boolean;
  /** Their role as it counts (countedRole(): member for someone who left, a guest or a bot). */
  role: KudosRole;
  /** Admin-only point giving is on and they're a member: that's why they can't give points. */
  adminsOnly: boolean;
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
  const role: KudosRole = isKudosRole(override?.role) ? override.role : "member";
  const unlimited = role === "super_admin";
  // Admin-only point giving takes giving away from members (and rewards managers, who give like
  // members) only; admins keep their own rules.
  const adminsOnly = defaults.givingMode === "admins_only" && !hasAdminRole(role);
  return {
    canGive: unlimited || (!adminsOnly && (override?.canGive ?? defaults.givingEnabledDefault !== false)),
    unlimited,
    role,
    adminsOnly,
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
  return {
    canGive: true,
    unlimited: false,
    role: "member",
    adminsOnly: false,
    allowance,
    period: "monthly",
    resetAt: null,
    own: { canGive: false, allowance: false, period: false },
  };
}

/** The giving line for a super admin, everywhere it's shown (Slack form and balance, the site). */
export const UNLIMITED_GIVING_TEXT = "Unlimited points to give";

/** The help line for a super admin's unlimited giving (Admin > People and their Admin > Points row). */
export const SUPER_ADMIN_HELP = "Can give any number of points. No allowance or reset period applies.";

// ---------------------------------------------------------------------------
// Roles and the company giving mode
// ---------------------------------------------------------------------------

/** In order of what they may do (the People picker shows them so): Rewards manager sits between Member and Admin. */
export const KUDOS_ROLES: readonly KudosRole[] = ["member", "rewards_manager", "admin", "super_admin"];

export const ROLE_LABELS: Readonly<Record<KudosRole, string>> = { member: "Member", rewards_manager: "Rewards manager", admin: "Admin", super_admin: "Super admin" };

/** One line per role, for Admin > People. */
export const ROLE_HELP: Readonly<Record<KudosRole, string>> = {
  member: "Sends kudos, and gives points within their limit when everyone can give points.",
  rewards_manager:
    "Handles reward requests and the Order queue (approve, decline, order, ship) and gets their notifications. No other Kudos admin; gives points like a member.",
  admin: "Uses Kudos admin and gives points within the limit a super admin sets, in both giving modes.",
  super_admin: `Everything an admin can do. ${SUPER_ADMIN_HELP} Only super admins change point limits, roles and the giving mode.`,
};

export function isKudosRole(value: unknown): value is KudosRole {
  return typeof value === "string" && (KUDOS_ROLES as readonly string[]).includes(value);
}

/** Admin-only first, as the toggle shows them. */
export const GIVING_MODES: readonly GivingMode[] = ["admins_only", "everyone"];

export const GIVING_MODE_LABELS: Readonly<Record<GivingMode, string>> = {
  admins_only: "Admin-only point giving",
  everyone: "Everyone point giving",
};

export const GIVING_MODE_HELP: Readonly<Record<GivingMode, string>> = {
  admins_only: "Only admins and super admins can give points. Everyone can still send kudos without points.",
  everyone: "Everyone can give points within their limit.",
};

export function isGivingMode(value: unknown): value is GivingMode {
  return typeof value === "string" && (GIVING_MODES as readonly string[]).includes(value);
}

/** Shown to regular admins next to read-only limit controls. */
export const ONLY_SUPER_ADMINS_LIMITS_TEXT = "Only super admins can change point limits.";

/**
 * Someone's role as it counts: their row's role while they're an active teammate who isn't a
 * guest or a bot, otherwise "member". Mirrors is_admin(), is_super_admin_user() and
 * create_kudos_with_points() in Postgres.
 */
export function countedRole(
  person: Pick<Person, "isActive" | "isBot" | "isGuest"> | null | undefined,
  giving: Pick<PersonGiving, "role"> | null | undefined,
): KudosRole {
  if (!person || !person.isActive || person.isBot || person.isGuest) return "member";
  return isKudosRole(giving?.role) ? giving.role : "member";
}

/** Whether someone's super admin role counts (countedRole()). */
export function isSuperAdmin(
  person: Pick<Person, "isActive" | "isBot" | "isGuest"> | null | undefined,
  giving: Pick<PersonGiving, "role"> | null | undefined,
): boolean {
  return countedRole(person, giving) === "super_admin";
}

/** Admin or super admin: Kudos admin, and points in both giving modes. */
export function hasAdminRole(role: KudosRole): boolean {
  return role === "admin" || role === "super_admin";
}

/**
 * The brief's guard against locking everyone out: changing `personId` to `role` would leave no
 * super admin while there's no owner (an email in admin_allowlist; `ownerCount` is 0 when the
 * table can't be read). Owners can always manage giving, so with any owner this never refuses and
 * a plain confirm is enough.
 * `superAdminIds`: the people whose super admin role counts now (isSuperAdmin()).
 */
export function leavesNoSuperAdmin(input: { ownerCount: number; superAdminIds: readonly string[]; personId: string; role: KudosRole }): boolean {
  if (input.ownerCount > 0 || input.role === "super_admin") return false;
  return input.superAdminIds.length > 0 && input.superAdminIds.every((id) => id === input.personId);
}

/**
 * Their giving row with the role read as "member" when it doesn't count (countedRole(): they
 * left, or are a guest or a bot), as the database does. Use it before effectiveGiving() wherever
 * the person is known, so "Unlimited" (or admin giving in admin-only mode) is never shown to
 * someone the database holds to the member rules.
 */
export function countedGiving(
  person: Pick<Person, "isActive" | "isBot" | "isGuest"> | null | undefined,
  own: PersonGiving | null | undefined,
): PersonGiving | null {
  if (!own) return null;
  const role = countedRole(person, own);
  return role === (isKudosRole(own.role) ? own.role : "member") ? own : { ...own, role };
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
