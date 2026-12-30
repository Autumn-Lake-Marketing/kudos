/**
 * Admin > Rewards > Order queue: which requests are bought by hand and shipped (premium gifts and
 * apparel, once approved), what stage each is at, and how its tracking reads. Pure (the page, the
 * DMs and the tests share it). The writes go through kudos_claim_order(), kudos_record_purchase() and
 * kudos_ship_order().
 */
import type { DirectGift, GiftOrder, OrderClaim, OrderDm, Prize, PrizeSourcing, PrizeType, Redemption, ShippingAddress } from "@/lib/domain/types";
import { answersText } from "@/lib/points/amounts";
import { activePointCost } from "@/lib/points/premium";
import { pointsValueCents } from "./price-value";
import { carrierOf } from "./tracking";

/** awaiting_address: a direct gift whose recipient hasn't confirmed where to ship it yet. */
export type OrderStage = "awaiting_address" | "to_order" | "ordered" | "shipped" | "delivered";

export const ORDER_STAGES: readonly OrderStage[] = ["awaiting_address", "to_order", "ordered", "shipped", "delivered"];

export const ORDER_STAGE_LABELS: Readonly<Record<OrderStage, string>> = {
  awaiting_address: "Waiting for address",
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
  // "Other" says nothing about the number.
  const carrier = carrierOf(r.trackingCarrier) === "Other" ? null : r.trackingCarrier?.trim();
  return carrier ? `${carrier} ${number}` : number;
}

/** A direct gift's stage, or null once it's cancelled. */
export function directGiftStage(g: Pick<DirectGift, "status">): OrderStage | null {
  return g.status === "cancelled" ? null : g.status;
}

/** One row of the queue: a request or a direct gift, with its buying details and order (admin-only). */
export interface OrderQueueRow {
  kind: "request" | "direct";
  id: string;
  giftName: string;
  /** What to buy exactly: the size and colour (apparel), and what they answered when they asked for it. */
  optionLabel: string | null;
  prizeId: string;
  personId: string;
  /** Points it cost (0 for a direct gift). */
  points: number;
  shipping: ShippingAddress | null;
  stage: OrderStage;
  /** When it joined the queue (approved, or sent). */
  since: Date;
  sentBy: string | null;
  note: string | null;
  trackingUrl: string | null;
  trackingNumber: string | null;
  trackingCarrier: string | null;
  sourcing: PrizeSourcing | null;
  order: GiftOrder | null;
  /** Who is buying it, while it isn't bought. */
  claim: OrderClaim | null;
  /** What its points are worth at 10 points = $1: the request's own points, or (a direct gift) the gift's today. */
  valueCents: number | null;
  /** The recipient's DMs so far, one per stage it reached here, in order (none for an older order). */
  dms: OrderDm[];
}

/** Whether an order still has to be claimed and bought (a shirt marked ordered before claims existed too). */
export function needsPurchase(row: Pick<OrderQueueRow, "stage" | "order">): boolean {
  return !row.order && (row.stage === "to_order" || row.stage === "ordered");
}

/** An admin may send a stage's DM again when it failed, or when nothing finished it. */
export function canRetryDm(dm: OrderDm, now: Date): boolean {
  return dm.sentAt === null && (dm.problem !== null || dm.claimedAt.getTime() < now.getTime() - 5 * 60_000);
}

export const inStageOrder = (dms: readonly OrderDm[]) => [...dms].sort((a, b) => ORDER_STAGES.indexOf(a.stage) - ORDER_STAGES.indexOf(b.stage));

/** The queue's rows (oldest first, so the longest wait is on top). */
export function orderQueueRows(input: {
  redemptions: readonly Redemption[];
  directGifts: readonly DirectGift[];
  prizes: ReadonlyMap<string, Pick<Prize, "type" | "pointCost" | "salePointCost" | "saleEndsAt">>;
  sourcing: ReadonlyMap<string, PrizeSourcing>;
  orders: readonly GiftOrder[];
  claims?: readonly OrderClaim[];
  dms?: readonly OrderDm[];
  now?: Date;
}): OrderQueueRow[] {
  const byRedemption = new Map(input.orders.flatMap((o) => (o.redemptionId ? [[o.redemptionId, o] as const] : [])));
  const byGift = new Map(input.orders.flatMap((o) => (o.directGiftId ? [[o.directGiftId, o] as const] : [])));
  const claims = new Map((input.claims ?? []).map((c) => [c.redemptionId ?? c.directGiftId, c] as const));
  const dms = new Map<string | null, OrderDm[]>();
  for (const d of inStageOrder(input.dms ?? [])) dms.set(d.redemptionId ?? d.directGiftId, [...(dms.get(d.redemptionId ?? d.directGiftId) ?? []), d]);
  const rows: OrderQueueRow[] = [];
  for (const r of input.redemptions) {
    const stage = orderStage(r);
    if (!stage || !isQueuePrize(input.prizes.get(r.prizeId)?.type)) continue;
    rows.push({
      kind: "request",
      id: r.id,
      giftName: r.prizeName,
      optionLabel: [r.optionLabel, answersText(r.answers)].filter(Boolean).join(" · ") || null,
      prizeId: r.prizeId,
      personId: r.personId,
      points: r.points,
      shipping: r.shipping,
      stage,
      since: r.approvedAt ?? r.requestedAt,
      sentBy: null,
      note: null,
      trackingUrl: r.trackingUrl,
      trackingNumber: r.trackingNumber ?? null,
      trackingCarrier: r.trackingCarrier ?? null,
      sourcing: input.sourcing.get(r.prizeId) ?? null,
      order: byRedemption.get(r.id) ?? null,
      claim: claims.get(r.id) ?? null,
      valueCents: pointsValueCents(r.points),
      dms: dms.get(r.id) ?? [],
    });
  }
  for (const g of input.directGifts) {
    const stage = directGiftStage(g);
    if (!stage) continue;
    const prize = input.prizes.get(g.prizeId);
    rows.push({
      kind: "direct",
      id: g.id,
      giftName: g.prizeName,
      optionLabel: null,
      prizeId: g.prizeId,
      personId: g.personId,
      points: 0,
      shipping: g.shipping,
      stage,
      since: g.createdAt,
      sentBy: g.sentBy,
      note: g.note,
      trackingUrl: g.trackingUrl,
      trackingNumber: g.trackingNumber,
      trackingCarrier: g.trackingCarrier,
      sourcing: input.sourcing.get(g.prizeId) ?? null,
      order: byGift.get(g.id) ?? null,
      claim: claims.get(g.id) ?? null,
      valueCents: pointsValueCents(prize ? activePointCost(prize, input.now) : null),
      dms: dms.get(g.id) ?? [],
    });
  }
  return rows.sort((a, b) => a.since.getTime() - b.since.getTime());
}
