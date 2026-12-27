/**
 * The premium gift shelf's pure rules: the points rule (with the super-admin markup), sales, and
 * the admin form's checks. kudos_points_for_cost() and kudos_request_redemption() in Postgres do the
 * same sums and are the source of truth; MemoryStore mirrors them.
 *
 * Points = ceil_to_5(regular cost in dollars × markup × points per dollar), where points per dollar
 * = 1 / settings.dollarsPerPoint. Everything is in integers so no float drift creeps in: cents, the
 * markup in ten-thousandths (1.07 = 10,700) and the point value in ten-thousandths of a dollar
 * (0.10 = 1,000): points = ceil(cents × markup / (rate × 500)) × 5. YETI Rambler $35 at 1.07 and
 * 10 points = $1: 3,500 × 10,700 / 500,000 = 74.9 → 75 → 375 points.
 */
import type { Prize, PrizeSourcing, StockStatus } from "@/lib/domain/types";
import { isAmazonUrl } from "@/lib/premium/amazon";

export const DEFAULT_PREMIUM_MARKUP = 1.07;
export const MIN_PREMIUM_MARKUP = 1;
export const MAX_PREMIUM_MARKUP = 3;
export const DEFAULT_PRICE_REVIEW_THRESHOLD_PCT = 10;
/** Points are rounded up to a multiple of this. */
export const POINTS_STEP = 5;

export const STOCK_STATUSES: readonly StockStatus[] = ["in_stock", "out_of_stock", "discontinued", "unknown"];
export const STOCK_LABELS: Readonly<Record<StockStatus, string>> = {
  in_stock: "In stock",
  out_of_stock: "Out of stock",
  discontinued: "Discontinued",
  unknown: "Not checked",
};

export function isStockStatus(value: string): value is StockStatus {
  return (STOCK_STATUSES as readonly string[]).includes(value);
}

/** Out of stock or discontinued hides a gift from the shop (it isn't archived). */
export function hidesFromShop(status: StockStatus): boolean {
  return status === "out_of_stock" || status === "discontinued";
}

/** A decimal to ten-thousandths (its stored precision), or null when it isn't positive. */
function tenThousandths(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const units = Math.round(value * 10_000);
  return units > 0 ? units : null;
}

/** Points for a cost in cents with this markup and point value (rounded up to 5), or null. */
export function premiumPoints(cents: number | null, markup: number, dollarsPerPoint: number): number | null {
  const m = tenThousandths(markup);
  const rate = tenThousandths(dollarsPerPoint);
  if (cents === null || !Number.isInteger(cents) || cents <= 0 || m === null || rate === null) return null;
  // Integers well under 2^53 (cents ≤ 100,000,000, markup ≤ 30,000): no rounding error.
  const d = rate * 100 * POINTS_STEP;
  return Math.ceil((cents * m) / d) * POINTS_STEP;
}

/** A sale counts while it has sale points and no end, or an end still in the future. */
export function isSaleActive(prize: Pick<Prize, "salePointCost" | "saleEndsAt">, now: Date = new Date()): boolean {
  if (prize.salePointCost === null || prize.salePointCost === undefined) return false;
  return !prize.saleEndsAt || prize.saleEndsAt.getTime() > now.getTime();
}

/** What a premium gift costs right now: the sale points while the sale is on, else its points. */
export function activePointCost(prize: Pick<Prize, "pointCost" | "salePointCost" | "saleEndsAt">, now: Date = new Date()): number | null {
  return isSaleActive(prize, now) ? prize.salePointCost! : prize.pointCost;
}

/** "1.07" → 1.07 (1 to 3, up to 4 decimals), or null. */
export function parseMarkup(text: string): number | null {
  const value = text.trim();
  if (!/^\d(\.\d{1,4})?$/.test(value)) return null;
  const n = Number(value);
  return n >= MIN_PREMIUM_MARKUP && n <= MAX_PREMIUM_MARKUP ? n : null;
}

/** "×1.07 (7% over cost)". */
export function markupText(markup: number): string {
  const pct = Math.round((markup - 1) * 10_000) / 100;
  return `×${markup.toFixed(4).replace(/0{1,2}$/, "")} (${pct.toLocaleString("en-US")}% over cost)`;
}

/** The suggested points for a gift (its regular cost through the rule), or null without a cost. */
export function suggestedPremiumPoints(sourcing: Pick<PrizeSourcing, "regularCostCents"> | null | undefined, markup: number, dollarsPerPoint: number): number | null {
  return premiumPoints(sourcing?.regularCostCents ?? null, markup, dollarsPerPoint);
}

/** "$35.00" from cents. */
export function centsText(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  const sign = cents < 0 ? "−" : "";
  return `${sign}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A check that read the price (an admin's, usually) is good for this long at a store that blocks the daily one. */
export const MANUAL_CHECK_DAYS = 7;

/**
 * Whether an admin has to look at a gift's store page: the daily check couldn't read it, and nobody
 * has recorded a price in the last MANUAL_CHECK_DAYS days (some stores block it every day). A gift
 * bought on Amazon is never checked for you, so it needs one that often too.
 */
export function needsManualCheck(sourcing: (Pick<PrizeSourcing, "botResult" | "lastCheckedAt"> & Partial<Pick<PrizeSourcing, "buyUrl">>) | null | undefined, now: Date): boolean {
  if (!sourcing || (sourcing.botResult !== "manual" && !isAmazonUrl(sourcing.buyUrl))) return false;
  return !sourcing.lastCheckedAt || sourcing.lastCheckedAt.getTime() <= now.getTime() - MANUAL_CHECK_DAYS * 86_400_000;
}

/** "free" / "$5.99", for shipping. */
export function shippingText(cents: number | null | undefined): string {
  return cents === 0 ? "free" : centsText(cents);
}

/** "35", "$35.00", "1,299.99" → cents (0 allowed when `allowZero`), or null. */
export function parseCents(text: string, options: { allowZero?: boolean } = {}): number | null {
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const cents = Number(m[1]!.replace(/,/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (cents > 100_000_000) return null;
  if (cents === 0) return options.allowZero ? 0 : null;
  return cents;
}

/**
 * The end of a sale typed on the admin form ("2026-12-01T23:59" from a datetime-local input, in
 * KUDOS_TIMEZONE), as an instant; empty = no end. Null for anything else.
 */
export function parseSaleEnd(text: string, timeZone: string): { ok: true; at: Date | null } | { ok: false } {
  const value = text.trim();
  if (!value) return { ok: true, at: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return { ok: false };
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  return { ok: true, at: zonedToUtc(y, mo, d, h, mi, timeZone) };
}

/** A wall-clock time in a time zone → the instant (DST-safe: corrects by the zone's offset twice). */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, timeZone: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at));
    const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) - at;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

/** A datetime-local value for an instant in a time zone ("2026-12-01T23:59"). */
export function toLocalInput(at: Date | null | undefined, timeZone: string): string {
  if (!at) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}
