/**
 * Admin > Redemptions: which tab a redemption sits under, and the one next step the list offers
 * for it. Pure (the page and its tests share it). Every other action stays on the redemption's
 * own page (/admin/redemptions/[id]).
 *
 *   Needs action: an admin has to do something (approve or decline, order it, retry or check a
 *                 vendor order, add a code, send a link that didn't go out)
 *   In progress:  waiting on someone else (a vendor order being placed, an order on its way)
 *   Done:         delivered, declined or cancelled
 */
import type { Prize, Redemption, RedemptionStatus } from "@/lib/domain/types";
import { MANUAL_NOTE, REDEEM_LABEL, REDEMPTION_STATUSES, redeemsInOneStep } from "@/lib/points/redemptions";
import { awaitsLinkDelivery } from "./deliver";

export const QUEUE_FILTERS = ["needs-action", "in-progress", "done", "all"] as const;

/** A premium gift's next step lives in Admin > Rewards > Order queue. */
export const ORDER_IN_QUEUE_TEXT = "Order gift";
export const SHIP_IN_QUEUE_TEXT = "Add tracking";
export type QueueFilter = (typeof QUEUE_FILTERS)[number];
export type QueueStage = Exclude<QueueFilter, "all">;

export const QUEUE_FILTER_LABELS: Readonly<Record<QueueFilter, string>> = {
  "needs-action": "Needs action",
  "in-progress": "In progress",
  done: "Done",
  all: "All",
};

/** A link's ?status=: one of the tabs, or (older links) a single status; anything else is the default. */
export function parseQueueFilter(value: string | undefined): QueueFilter | RedemptionStatus {
  if (value === "open") return "needs-action";
  if ((QUEUE_FILTERS as readonly string[]).includes(value ?? "")) return value as QueueFilter;
  if ((REDEMPTION_STATUSES as readonly string[]).includes(value ?? "")) return value as RedemptionStatus;
  return "needs-action";
}

type QueueRedemption = Pick<Redemption, "status" | "provider" | "providerStatus">;

/** A vendor order is open (sent, not finished): someone has to check it, but nothing to decide. */
function vendorOrderOpen(r: QueueRedemption): boolean {
  return r.status === "approved" && r.provider !== "manual" && (r.providerStatus === "pending" || r.providerStatus === "placed");
}

export function queueStage(r: QueueRedemption): QueueStage {
  if (r.status === "delivered" || r.status === "declined" || r.status === "cancelled") return "done";
  if (r.status === "requested") return "needs-action";
  if (r.status === "approved") return vendorOrderOpen(r) && r.providerStatus === "pending" ? "in-progress" : "needs-action";
  if (awaitsLinkDelivery(r)) return "needs-action";
  return "in-progress";
}

export function inFilter(r: QueueRedemption, filter: QueueFilter | RedemptionStatus): boolean {
  if (filter === "all") return true;
  if ((QUEUE_FILTERS as readonly string[]).includes(filter)) return queueStage(r) === filter;
  return r.status === filter;
}

/**
 * The single next step the list shows (a one-click button), or null when the next step needs a
 * decision or more input (a gift card code, a gift card not picked yet, a failed vendor order): then
 * the row says so and links to the redemption's page.
 */
export type PrimaryAction =
  /** `note`: a small line under the button ("This needs to be done manually."). */
  | { kind: "transition"; to: RedemptionStatus; label: string; note?: string }
  | { kind: "check-vendor"; label: string }
  | { kind: "send-link"; label: string }
  /** A custom prize or donation: done in one step (spends the points once, ends "Redeemed"). */
  | { kind: "redeem"; label: string; note: string };

export interface QueueContext {
  /** The vendor that handles this one's next step ("Tremendous"), or null for manual. */
  vendor: string | null;
  prize: Pick<Prize, "type" | "denominations"> | undefined;
  denominationId: string | null;
}

type ActionRow = QueueRedemption & Pick<Redemption, "providerRef" | "tremendousProductId">;

export function primaryAction(r: ActionRow, ctx: QueueContext): PrimaryAction | null {
  const giftCard = ctx.prize?.type === "gift_card";
  // A premium gift is ordered and shipped from the Order queue (order number, what we paid,
  // tracking), so the list has no one-click order or ship step for it.
  if (ctx.prize?.type === "premium_gift" && (r.status === "approved" || r.status === "ordered")) return null;
  const oneStep = redeemsInOneStep(ctx.prize?.type);
  // A custom prize or donation is handed over by an admin: one step, from approved (or from an
  // older request that was marked ordered before this step existed).
  if (oneStep && !ctx.vendor && (r.status === "approved" || r.status === "ordered" || r.status === "shipped")) {
    return { kind: "redeem", label: REDEEM_LABEL, note: MANUAL_NOTE };
  }
  switch (r.status) {
    case "requested":
      return { kind: "transition", to: "approved", label: "Approve" };
    case "approved": {
      if (ctx.vendor && vendorOrderOpen(r)) return { kind: "check-vendor", label: `Check ${ctx.vendor}` };
      if (ctx.vendor) {
        if (r.providerStatus === "failed" && r.providerRef) return null;
        const denom = ctx.prize?.denominations.find((d) => d.id === ctx.denominationId);
        // The product it was asked for (F13 snapshot), else the amount's current mapping.
        if (denom && !(r.tremendousProductId ?? denom.tremendousProductId)) return null;
        return { kind: "transition", to: "ordered", label: r.providerStatus === "failed" ? `Retry with ${ctx.vendor}` : `Order with ${ctx.vendor}` };
      }
      // Tremendous was turned off with its order still open: settle it there, never buy it again by hand.
      if (vendorOrderOpen(r)) return null;
      // A gift card bought by hand (Tremendous off) gets the same reminder; apparel is unchanged.
      return giftCard ? { kind: "transition", to: "ordered", label: "Mark ordered", note: MANUAL_NOTE } : { kind: "transition", to: "ordered", label: "Mark ordered" };
    }
    case "ordered":
      if (ctx.vendor) return { kind: "transition", to: "shipped", label: "Send the link" };
      // A pasted gift card code, or a parcel's tracking link, is typed in on the redemption's page.
      return giftCard || ctx.prize?.type === "apparel" ? null : { kind: "transition", to: "shipped", label: "Mark shipped" };
    case "shipped":
      return awaitsLinkDelivery(r) ? { kind: "send-link", label: "Send the link" } : { kind: "transition", to: "delivered", label: "Mark delivered" };
    default:
      return null;
  }
}

/** Why the list has no button for this one (shown in the row, with a link to its page). */
export function needsAttention(r: ActionRow, ctx: QueueContext): string | null {
  if (primaryAction(r, ctx) !== null || queueStage(r) === "done") return null;
  if (ctx.prize?.type === "premium_gift" && r.status === "approved") return ORDER_IN_QUEUE_TEXT;
  if (ctx.prize?.type === "premium_gift" && r.status === "ordered") return SHIP_IN_QUEUE_TEXT;
  if (r.status === "approved" && r.providerStatus === "failed") return `${ctx.vendor ?? "The vendor"} order didn't go through`;
  if (r.status === "approved" && vendorOrderOpen(r)) {
    const name = r.provider.charAt(0).toUpperCase() + r.provider.slice(1);
    return `Has a ${name} order: turn ${name} back on and check it (don't buy it by hand)`;
  }
  if (r.status === "approved") return "Needs its gift card picked before ordering";
  if (r.status === "ordered") return ctx.prize?.type === "apparel" ? "Add the tracking link" : "Add the gift card code";
  return null;
}

/** Every status a request can still need someone in (delivered, declined and cancelled are done). */
export const OPEN_STATUSES: readonly RedemptionStatus[] = ["requested", "approved", "ordered", "shipped"];

/** The requests on the "Needs action" tab (the sidebar's Requests badge and the Overview inbox). */
export function needsAction<T extends QueueRedemption>(redemptions: readonly T[]): T[] {
  return redemptions.filter((r) => queueStage(r) === "needs-action");
}
