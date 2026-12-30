/**
 * What an order may cost against what its points are worth (pure, in whole cents). The value is always
 * 10 points = $1, from the points the order itself cost (a sale's included), never today's catalogue
 * price; kudos_record_purchase() works it out the same way. A higher price only warns: whoever buys it
 * can go on, and nobody is charged more points.
 */
import type { PrizeSourcing } from "@/lib/domain/types";
import { centsText } from "@/lib/points/premium";

export const CENTS_PER_POINT = 10;

export function pointsValueCents(points: number | null): number | null {
  return points === null ? null : points * CENTS_PER_POINT;
}

/** How far a price is over the value; 0 when it isn't (or there's no value to compare with). */
export function overPriceCents(priceCents: number, valueCents: number | null): number {
  return valueCents === null ? 0 : Math.max(0, priceCents - valueCents);
}

/** What we know it costs today: the last price seen (or the regular one), plus shipping when known. */
export function knownCost(sourcing: Pick<PrizeSourcing, "currentCostCents" | "regularCostCents" | "shippingCents"> | null): { cents: number; withShipping: boolean } | null {
  const price = sourcing?.currentCostCents ?? sourcing?.regularCostCents ?? null;
  if (price === null) return null;
  const shipping = sourcing?.shippingCents ?? null;
  return { cents: price + (shipping ?? 0), withShipping: shipping !== null };
}

/** "That's $0.01 more than its points are worth ($30.00)." */
export function overPriceText(overCents: number, valueCents: number): string {
  return `That's ${centsText(overCents)} more than its points are worth (${centsText(valueCents)}).`;
}
