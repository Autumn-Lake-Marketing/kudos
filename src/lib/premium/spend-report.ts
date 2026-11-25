/**
 * Admin > Rewards > Reports: what physical gifts cost us. One row per placed order (a premium gift
 * or apparel request, or a direct gift) with:
 *
 *   points value      the points it cost × the point value (whole cents, as centsForPoints() rounds;
 *                     0 for a direct gift, which spends no points)
 *   actual paid       what we paid (gift_orders.actual_paid_cents)
 *   difference        points value − actual paid (positive: we paid less than the points are worth)
 *   old platform      compare_coins × $0.10, where the old rewards platform priced the same item
 *   savings           old platform price − actual paid
 *
 * Totals by month (the order's month in KUDOS_TIMEZONE) and overall. Pure; integer cents only.
 * The CSV has no addresses (the existing exports never include street, postal code or phone).
 */
import { csvCell } from "@/lib/analytics/export";
import type { DirectGift, GiftOrder, Person, PrizeSourcing, Redemption } from "@/lib/domain/types";
import { centsForPoints } from "@/lib/points/amounts";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

/** The old platform's coins are 10 cents each (100 coins = $10). */
export const COMPARE_COIN_CENTS = 10;

export interface SpendRow {
  orderId: string;
  kind: "request" | "direct";
  /** YYYY-MM in KUDOS_TIMEZONE. */
  month: string;
  orderedAt: Date;
  giftName: string;
  personName: string;
  /** The sending admin (direct gifts). */
  sentBy: string | null;
  orderNumber: string;
  points: number;
  pointsValueCents: number;
  actualPaidCents: number;
  differenceCents: number;
  compareCents: number | null;
  savingsCents: number | null;
}

export interface SpendTotals {
  orders: number;
  points: number;
  pointsValueCents: number;
  actualPaidCents: number;
  differenceCents: number;
  /** Over the orders that have an old platform price only. */
  comparedOrders: number;
  compareCents: number;
  savingsCents: number;
}

export interface SpendReport {
  rows: SpendRow[];
  months: { month: string; totals: SpendTotals }[];
  totals: SpendTotals;
}

const name = (p: Person | undefined) => p?.realName ?? p?.displayName ?? "Unknown";

function totalsOf(rows: readonly SpendRow[]): SpendTotals {
  const t: SpendTotals = { orders: 0, points: 0, pointsValueCents: 0, actualPaidCents: 0, differenceCents: 0, comparedOrders: 0, compareCents: 0, savingsCents: 0 };
  for (const r of rows) {
    t.orders += 1;
    t.points += r.points;
    t.pointsValueCents += r.pointsValueCents;
    t.actualPaidCents += r.actualPaidCents;
    t.differenceCents += r.differenceCents;
    if (r.compareCents !== null) {
      t.comparedOrders += 1;
      t.compareCents += r.compareCents;
      t.savingsCents += r.savingsCents!;
    }
  }
  return t;
}

export function spendReport(input: {
  orders: readonly GiftOrder[];
  redemptions: readonly Redemption[];
  directGifts: readonly DirectGift[];
  people: readonly Person[];
  sourcing: readonly PrizeSourcing[];
  dollarsPerPoint: number;
  timeZone: string;
}): SpendReport {
  const redemptions = new Map(input.redemptions.map((r) => [r.id, r]));
  const gifts = new Map(input.directGifts.map((g) => [g.id, g]));
  const people = new Map(input.people.map((p) => [p.id, p]));
  const coins = new Map(input.sourcing.map((s) => [s.prizeId, s.compareCoins]));
  const rows: SpendRow[] = [];
  for (const o of input.orders) {
    const r = o.redemptionId ? redemptions.get(o.redemptionId) : undefined;
    const g = o.directGiftId ? gifts.get(o.directGiftId) : undefined;
    if (!r && !g) continue;
    // A cancelled direct gift has no spend (it can only be cancelled before it's ordered).
    if (g?.status === "cancelled") continue;
    const points = r?.points ?? 0;
    const pointsValueCents = r ? (centsForPoints(points, input.dollarsPerPoint) ?? 0) : 0;
    const prizeId = r?.prizeId ?? g!.prizeId;
    const c = coins.get(prizeId) ?? null;
    const compareCents = c === null ? null : c * COMPARE_COIN_CENTS;
    rows.push({
      orderId: o.id,
      kind: r ? "request" : "direct",
      month: toIsoDate(zonedDate(o.orderedAt, input.timeZone)).slice(0, 7),
      orderedAt: o.orderedAt,
      giftName: r?.prizeName ?? g!.prizeName,
      personName: name(people.get(r?.personId ?? g!.personId)),
      sentBy: g?.sentBy ?? null,
      orderNumber: o.orderNumber,
      points,
      pointsValueCents,
      actualPaidCents: o.actualPaidCents,
      differenceCents: pointsValueCents - o.actualPaidCents,
      compareCents,
      savingsCents: compareCents === null ? null : compareCents - o.actualPaidCents,
    });
  }
  rows.sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime());
  const monthKeys = [...new Set(rows.map((r) => r.month))].sort().reverse();
  return {
    rows,
    months: monthKeys.map((month) => ({ month, totals: totalsOf(rows.filter((r) => r.month === month)) })),
    totals: totalsOf(rows),
  };
}

export const SPEND_COLUMNS = [
  "month",
  "ordered_on",
  "kind",
  "gift",
  "person",
  "sent_by",
  "order_number",
  "points",
  "points_value_usd",
  "actual_paid_usd",
  "difference_usd",
  "old_platform_price_usd",
  "savings_vs_old_platform_usd",
] as const;

const usd = (cents: number | null) => (cents === null ? null : Number((cents / 100).toFixed(2)));

/** One line per order (no addresses, no gift card codes). */
export function spendReportCsv(report: SpendReport, timeZone: string): string {
  const lines = [SPEND_COLUMNS.join(",")];
  for (const r of report.rows) {
    lines.push(
      [
        r.month,
        toIsoDate(zonedDate(r.orderedAt, timeZone)),
        r.kind === "direct" ? "Direct gift" : "Points",
        r.giftName,
        r.personName,
        r.sentBy,
        r.orderNumber,
        r.points,
        usd(r.pointsValueCents),
        usd(r.actualPaidCents),
        usd(r.differenceCents),
        usd(r.compareCents),
        usd(r.savingsCents),
      ]
        .map((v) => csvCell(v))
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
