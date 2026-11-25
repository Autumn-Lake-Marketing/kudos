/**
 * Admin > Rewards > Order queue: which requests are bought by hand and shipped (premium gifts and
 * apparel, once approved), what stage each is at, and how its tracking reads. Pure (the page, the
 * DMs and the tests share it). The writes go through kudos_record_gift_order() and kudos_ship_gift().
 */
import type { GiftOrder, PrizeSourcing, PrizeType, Redemption } from "@/lib/domain/types";

export type OrderStage = "to_order" | "ordered" | "shipped" | "delivered";

export const ORDER_STAGES: readonly OrderStage[] = ["to_order", "ordered", "shipped", "delivered"];

export const ORDER_STAGE_LABELS: Readonly<Record<OrderStage, string>> = {
  to_order: "To order",
  ordered: "Ordered",
  shipped: "Shipped",
  delivered: "Delivered",
};

/** Prize types the Order queue handles (bought by hand and shipped). */
export const QUEUE_PRIZE_TYPES: readonly PrizeType[] = ["premium_gift", "apparel"];

export function isQueuePrize(type: PrizeType | null | undefined): boolean {
  return type !== null && type !== undefined && QUEUE_PRIZE_TYPES.includes(type);
}

/** Where a request is in the queue, or null when it isn't in it (still waiting for approval, declined, cancelled). */
export function orderStage(r: Pick<Redemption, "status">): OrderStage | null {
  switch (r.status) {
    case "approved":
      return "to_order";
    case "ordered":
      return "ordered";
    case "shipped":
      return "shipped";
    case "delivered":
      return "delivered";
    default:
      return null;
  }
}

/** A parse of the ?stage= filter (default: to order). */
export function parseOrderStage(value: string | undefined): OrderStage | "all" {
  if (value === "all") return "all";
  return (ORDER_STAGES as readonly string[]).includes(value ?? "") ? (value as OrderStage) : "to_order";
}

/** "UPS 1Z999" / "1Z999" / null. */
export function trackingText(r: Pick<Redemption, "trackingNumber" | "trackingCarrier">): string | null {
  const number = r.trackingNumber?.trim();
  if (!number) return null;
  const carrier = r.trackingCarrier?.trim();
  return carrier ? `${carrier} ${number}` : number;
}

/** One row of the queue: the request with its buying details and order (admin-only). */
export interface OrderQueueRow {
  redemption: Redemption;
  stage: OrderStage;
  sourcing: PrizeSourcing | null;
  order: GiftOrder | null;
}

/** The queue's rows for a stage (oldest approval first, so the longest wait is on top). */
export function orderQueueRows(
  redemptions: readonly Redemption[],
  prizeTypes: ReadonlyMap<string, PrizeType>,
  sourcing: ReadonlyMap<string, PrizeSourcing>,
  orders: ReadonlyMap<string, GiftOrder>,
  filter: OrderStage | "all",
): OrderQueueRow[] {
  return redemptions
    .filter((r) => isQueuePrize(prizeTypes.get(r.prizeId)))
    .flatMap((r) => {
      const stage = orderStage(r);
      if (!stage || (filter !== "all" && stage !== filter)) return [];
      return [{ redemption: r, stage, sourcing: sourcing.get(r.prizeId) ?? null, order: orders.get(r.id) ?? null }];
    })
    .sort((a, b) => (a.redemption.approvedAt?.getTime() ?? 0) - (b.redemption.approvedAt?.getTime() ?? 0));
}
