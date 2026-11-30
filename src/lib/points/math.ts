/**
 * Pure points math. The append-only ledger is the source of truth; everything here derives
 * from it. The Postgres functions (supabase/migrations/*_points_functions.sql) enforce the
 * same rules transactionally, and MemoryStore uses these helpers to mirror them.
 */
import type { AllowancePeriod, LedgerEntry, PointsConfig } from "@/lib/domain/types";
import { addDays, startOfZonedDay, zonedDate, type CalendarDate } from "@/lib/time/zoned";
import { allowanceWindow, monthlyGiving, periodPhrase, type EffectiveGiving } from "./giving";

export interface MonthWindow {
  /** The 1st of the month, local to `timeZone`. */
  startDate: CalendarDate;
  /** The 1st of the next month: when the allowance resets. */
  nextStartDate: CalendarDate;
  /** Instant the month starts (inclusive). */
  start: Date;
  /** Instant the next month starts (exclusive). */
  end: Date;
  /** "2026-11" */
  key: string;
  timeZone: string;
}

/** The calendar month containing `now`, in `timeZone`. Allowances reset at its `end`. */
export function monthWindow(now: Date, timeZone: string): MonthWindow {
  const today = zonedDate(now, timeZone);
  const startDate: CalendarDate = { year: today.year, month: today.month, day: 1 };
  const nextStartDate: CalendarDate =
    today.month === 12 ? { year: today.year + 1, month: 1, day: 1 } : { year: today.year, month: today.month + 1, day: 1 };
  return {
    startDate,
    nextStartDate,
    start: startOfZonedDay(startDate, timeZone),
    end: startOfZonedDay(nextStartDate, timeZone),
    key: `${startDate.year}-${String(startDate.month).padStart(2, "0")}`,
    timeZone,
  };
}

/** The month before `window` (for "last month" comparisons). */
export function previousMonth(window: MonthWindow): MonthWindow {
  return monthWindow(new Date(window.start.getTime() - 1), window.timeZone);
}

/** A null bound is open (a manual allowance that was never reset starts at the beginning). */
export function inWindow(date: Date, window: { start: Date | null; end: Date | null }): boolean {
  return (window.start === null || date >= window.start) && (window.end === null || date < window.end);
}

// ---------------------------------------------------------------------------
// Allowance (giving)
// ---------------------------------------------------------------------------

/** Points `giverId` gave during `window`. */
export function allowanceUsed(ledger: LedgerEntry[], giverId: string, window: { start: Date | null; end: Date | null }): number {
  let used = 0;
  for (const e of ledger) if (e.kind === "give" && e.giverId === giverId && inWindow(e.createdAt, window)) used += e.amount;
  return used;
}

export interface AllowanceSummary {
  /**
   * A super admin: no allowance and no window, so `allowance`, `used` and `remaining` are 0 and
   * `resetsOn` is null. Show "Unlimited" (UNLIMITED_GIVING_TEXT), never the numbers.
   */
  unlimited?: boolean;
  allowance: number;
  used: number;
  /** Never negative, even if the allowance was lowered mid-period. No rollover. */
  remaining: number;
  period: AllowancePeriod;
  /** Local date the allowance resets on its own (e.g. the 1st of next month); null = manual. */
  resetsOn: CalendarDate | null;
}

/**
 * What `giverId` can still give in the window containing `now`. `giving` is their effective
 * setting (giving.ts), or a plain number for a monthly allowance with no resets.
 */
export function allowanceSummary(
  ledger: LedgerEntry[],
  giverId: string,
  giving: number | EffectiveGiving,
  now: Date,
  timeZone: string,
): AllowanceSummary {
  const g = typeof giving === "number" ? monthlyGiving(giving) : giving;
  if (g.unlimited) return unlimitedSummary(g.period);
  const window = allowanceWindow(now, timeZone, g.period, g.resetAt);
  const used = allowanceUsed(ledger, giverId, window);
  return { allowance: g.allowance, used, remaining: Math.max(0, g.allowance - used), period: g.period, resetsOn: window.resetsOn };
}

/** A super admin's "allowance": unlimited, nothing counted. */
export function unlimitedSummary(period: AllowancePeriod): AllowanceSummary {
  return { unlimited: true, allowance: 0, used: 0, remaining: 0, period, resetsOn: null };
}

// ---------------------------------------------------------------------------
// Earned balance (spending)
// ---------------------------------------------------------------------------

export interface Balance {
  /** Points received in kudos, plus admin adjustments and rewards (e.g. for finishing a survey). Never expires. */
  earned: number;
  /** Points reserved by redemption requests that aren't ordered or declined yet. */
  held: number;
  /** Points finally spent on placed orders. */
  spent: number;
  /** What can still be spent: earned − held − spent. */
  available: number;
}

export function balanceOf(ledger: LedgerEntry[], personId: string): Balance {
  let earned = 0;
  let holds = 0;
  let releases = 0;
  let spent = 0;
  for (const e of ledger) {
    if (e.personId !== personId) continue;
    if (e.kind === "give" || e.kind === "adjust" || e.kind === "reward") earned += e.amount;
    else if (e.kind === "hold") holds += e.amount;
    else if (e.kind === "release") releases += e.amount;
    else if (e.kind === "spend") spent += e.amount;
  }
  const held = holds - releases - spent;
  return { earned, held, spent, available: earned - held - spent };
}

/**
 * Points received all time: every point from kudos plus every admin addition and reward (rewards
 * are always positive). Spending, holds and admin deductions don't lower it (it's what they've
 * collected, not what's left).
 */
export function lifetimeReceived(ledger: LedgerEntry[], personId: string): number {
  let total = 0;
  for (const e of ledger) {
    if (e.personId !== personId) continue;
    if (e.kind === "give" || e.kind === "reward" || (e.kind === "adjust" && e.amount > 0)) total += e.amount;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Rules for giving and redeeming
// ---------------------------------------------------------------------------

export type GiveProblem = "self" | "points_off" | "giving_off" | "not_an_option" | "over_allowance";

export interface RecipientPoints {
  personId: string;
  amount: number;
}

export type GiveCheck = { ok: true; total: number } | { ok: false; problem: GiveProblem; message: string };

export function pointsPhrase(n: number): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "point" : "points"}`;
}

/** "0, 10, 25 or 50" */
export function optionsPhrase(options: readonly number[]): string {
  const list = options.filter((o) => o > 0).map(String);
  return list.length <= 1 ? (list[0] ?? "0") : `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`;
}

export const GIVING_OFF_MESSAGE = "Giving points isn't turned on for you, so kudos can't carry points. Send it without points.";

/**
 * Super admins may give any whole number of points, not only the presets, up to this many per
 * person in one kudos (so a typo can't create millions of points). create_kudos_with_points()
 * has the same limit.
 */
export const MAX_POINTS_PER_PERSON = 100_000;

/** "You can give up to 100,000 points per person." */
export const OVER_MAX_POINTS_TEXT = `You can give up to ${MAX_POINTS_PER_PERSON.toLocaleString("en-US")} points per person.`;
/** A super admin's `/kudos +N` with a badly placed comma ("+1,5000"). */
export const POINTS_FORMAT_TEXT = "Write the points as a whole number, like +1500 or +1,500.";
/** A typed amount that isn't a whole number of 1 or more. */
export const WHOLE_POINTS_TEXT = "Enter a whole number of points, 1 or more.";

/** One of the company's preset amounts (0, "no points", always is). */
export function isPresetAmount(amount: number, options: readonly number[]): boolean {
  return amount === 0 || options.includes(amount);
}

/** Not one of the presets: the message a member or admin gets for it. */
export function notAnOptionText(options: readonly number[]): string {
  return `Points can be ${optionsPhrase(options)} per person.`;
}

/**
 * A typed points amount ("37", " 1500 "): empty = none typed (null), a whole number from 1 to
 * MAX_POINTS_PER_PERSON = that amount, anything else (0, negative, decimals, letters, too big)
 * = why not. Who may use a typed amount at all is decided on the server (checkGive()).
 */
export function parseTypedPoints(raw: string | null | undefined): { ok: true; amount: number | null } | { ok: false; message: string } {
  const text = (raw ?? "").trim();
  if (!text) return { ok: true, amount: null };
  if (!/^\d+$/.test(text)) return { ok: false, message: WHOLE_POINTS_TEXT };
  const digits = text.replace(/^0+/, "");
  if (digits.length > String(MAX_POINTS_PER_PERSON).length) return { ok: false, message: OVER_MAX_POINTS_TEXT };
  const amount = Number(text);
  if (amount < 1) return { ok: false, message: WHOLE_POINTS_TEXT };
  if (amount > MAX_POINTS_PER_PERSON) return { ok: false, message: OVER_MAX_POINTS_TEXT };
  return { ok: true, amount };
}

/**
 * Can `giverId` attach these per-recipient points? Plain kudos (all zero) always pass, even
 * with points turned off or giving off for them. `remaining` is the giver's allowance left in
 * the current window (`period`, monthly if left out); `canGive` is their giving switch (on if
 * left out). `unlimited` (a super admin): no allowance check; every other check still applies.
 */
export function checkGive(input: {
  giverId: string;
  recipients: RecipientPoints[];
  config: Pick<PointsConfig, "pointsEnabled" | "pointOptions">;
  remaining: number;
  canGive?: boolean;
  period?: AllowancePeriod;
  unlimited?: boolean;
}): GiveCheck {
  if (input.recipients.some((r) => r.personId === input.giverId)) {
    return { ok: false, problem: "self", message: "You can't give kudos or points to yourself. Pick a teammate instead." };
  }
  const total = input.recipients.reduce((n, r) => n + r.amount, 0);
  if (total === 0) return { ok: true, total: 0 };
  if (!input.config.pointsEnabled) {
    return { ok: false, problem: "points_off", message: "Points are turned off right now, so kudos can't carry points. Send it without points." };
  }
  if (input.canGive === false && !input.unlimited) return { ok: false, problem: "giving_off", message: GIVING_OFF_MESSAGE };
  if (input.recipients.some((r) => !Number.isInteger(r.amount) || r.amount < 0)) {
    return { ok: false, problem: "not_an_option", message: WHOLE_POINTS_TEXT };
  }
  // A super admin (their counted role, read from the database) may give any whole number up to
  // the limit; everyone else only the presets.
  if (input.unlimited) {
    if (input.recipients.some((r) => r.amount > MAX_POINTS_PER_PERSON)) return { ok: false, problem: "not_an_option", message: OVER_MAX_POINTS_TEXT };
  } else if (input.recipients.some((r) => !isPresetAmount(r.amount, input.config.pointOptions))) {
    return { ok: false, problem: "not_an_option", message: notAnOptionText(input.config.pointOptions) };
  }
  if (!input.unlimited && total > input.remaining) {
    return {
      ok: false,
      problem: "over_allowance",
      message: `That's ${pointsPhrase(total)}, but you have ${pointsPhrase(input.remaining)} left to give ${periodPhrase(input.period ?? "monthly")}.`,
    };
  }
  return { ok: true, total };
}

export type RedeemCheck = { ok: true } | { ok: false; message: string };

/** Earned balance can't go below zero: no overspending. */
export function checkRedeem(input: { pointsEnabled: boolean; available: number; cost: number }): RedeemCheck {
  if (!input.pointsEnabled) return { ok: false, message: "Points are turned off, so the prize shop is closed." };
  if (input.cost > input.available) {
    return { ok: false, message: `You need ${pointsPhrase(input.cost)} but have ${pointsPhrase(Math.max(0, input.available))} available.` };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Totals, budget and leaderboard
// ---------------------------------------------------------------------------

/** Sum of one kind of entry inside a window (e.g. points given or redeemed this month). */
export function totalOf(ledger: LedgerEntry[], kind: LedgerEntry["kind"], window?: { start: Date; end: Date }): number {
  let total = 0;
  for (const e of ledger) if (e.kind === kind && (!window || inWindow(e.createdAt, window))) total += e.amount;
  return total;
}

export interface SpendEstimate {
  /** Points finally spent (ordered) in the window. */
  points: number;
  /** points × rate, rounded to cents. A planning estimate, not a payment. */
  dollars: number;
}

export function spendEstimate(ledger: LedgerEntry[], window: { start: Date; end: Date }, dollarsPerPoint: number): SpendEstimate {
  const points = totalOf(ledger, "spend", window);
  return { points, dollars: dollarsFor(points, dollarsPerPoint) };
}

export function dollarsFor(points: number, dollarsPerPoint: number): number {
  return Math.round(points * dollarsPerPoint * 100) / 100;
}

export function formatUsd(dollars: number): string {
  return dollars.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export interface LeaderboardRow {
  personId: string;
  /** Points received in kudos (adjustments and rewards don't count: it's recognition from teammates). */
  earned: number;
  /** Different people who gave them points. */
  givers: number;
}

/** Points earned from teammates, most first. `window` omitted = all time. */
export function leaderboard(ledger: LedgerEntry[], window?: { start: Date; end: Date }, limit = 10): LeaderboardRow[] {
  const earned = new Map<string, number>();
  const givers = new Map<string, Set<string>>();
  for (const e of ledger) {
    if (e.kind !== "give" || (window && !inWindow(e.createdAt, window))) continue;
    earned.set(e.personId, (earned.get(e.personId) ?? 0) + e.amount);
    if (!givers.has(e.personId)) givers.set(e.personId, new Set());
    givers.get(e.personId)!.add(e.giverId ?? "");
  }
  return [...earned.entries()]
    .map(([personId, n]) => ({ personId, earned: n, givers: givers.get(personId)?.size ?? 0 }))
    .sort((a, b) => b.earned - a.earned || b.givers - a.givers || a.personId.localeCompare(b.personId))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Settings input
// ---------------------------------------------------------------------------

export const MAX_POINT_OPTIONS = 8;
export const MAX_POINT_OPTION = 100_000;

/** "0, 10, 25, 50" → [0, 10, 25, 50] (sorted, unique), or an error for the settings form. */
export function parsePointOptions(text: string): { ok: true; options: number[] } | { ok: false; message: string } {
  const parts = text
    .split(/[\s,/]+/)
    .map((p) => p.trim().replace(/^\+/, ""))
    .filter(Boolean);
  if (parts.length === 0) return { ok: false, message: "Add at least one point option, e.g. 10, 25, 50." };
  const options: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return { ok: false, message: `“${p}” isn't a whole number of points.` };
    const n = Number(p);
    if (n > MAX_POINT_OPTION) return { ok: false, message: `Point options can be at most ${MAX_POINT_OPTION.toLocaleString("en-US")}.` };
    if (!options.includes(n)) options.push(n);
  }
  if (!options.includes(0)) options.push(0);
  if (options.length > MAX_POINT_OPTIONS) return { ok: false, message: `Use at most ${MAX_POINT_OPTIONS - 1} amounts besides 0.` };
  return { ok: true, options: options.sort((a, b) => a - b) };
}

/** Next allowance reset as a local date ("Dec 1"), shown next to remaining points. */
export function resetDate(now: Date, timeZone: string): CalendarDate {
  return monthWindow(now, timeZone).nextStartDate;
}

/** Days until the allowance resets (1 on the last day of the month). */
export function daysUntilReset(now: Date, timeZone: string): number {
  const today = zonedDate(now, timeZone);
  const next = resetDate(now, timeZone);
  let days = 0;
  for (let d = today; d.year !== next.year || d.month !== next.month || d.day !== next.day; d = addDays(d, 1)) days += 1;
  return days;
}
