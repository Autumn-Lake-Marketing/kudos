/**
 * The redemption status machine (mirrors transition_redemption() in Postgres):
 *
 *   requested → approved → ordered → shipped → delivered
 *        ↘          ↘                  (shipped is optional: ordered → delivered)
 *         declined   declined
 *        ↘
 *         cancelled (by the requester only, never an admin step: kudos_cancel_redemption_for())
 *
 * Points: held on request; approved keeps the hold; declined returns it; ordered turns it into
 * a final spend; shipped and delivered never charge again. No decline after ordered.
 */
import type { LedgerKind, PrizeType, Redemption, RedemptionStatus } from "@/lib/domain/types";

export const REDEMPTION_STATUSES: readonly RedemptionStatus[] = ["requested", "approved", "ordered", "shipped", "delivered", "declined", "cancelled"];

/** The happy path, for progress trackers. */
export const PROGRESS_STEPS: readonly RedemptionStatus[] = ["requested", "approved", "ordered", "shipped", "delivered"];

export const NEXT_STATUSES: Readonly<Record<RedemptionStatus, readonly RedemptionStatus[]>> = {
  requested: ["approved", "declined"],
  approved: ["ordered", "declined"],
  ordered: ["shipped", "delivered"],
  shipped: ["delivered"],
  delivered: [],
  declined: [],
  cancelled: [],
};

export const STATUS_LABELS: Readonly<Record<RedemptionStatus, string>> = {
  requested: "Requested",
  approved: "Approved",
  ordered: "Ordered",
  shipped: "Shipped",
  delivered: "Delivered",
  declined: "Declined",
  cancelled: "Cancelled",
};

/** The recorded decision is independent of the approval mode in effect today. */
export const AUTO_APPROVER = "auto-approve";

/** Labels for the admin's buttons. */
export const ACTION_LABELS: Readonly<Record<RedemptionStatus, string>> = {
  requested: "Request",
  approved: "Approve",
  ordered: "Mark ordered",
  shipped: "Mark shipped",
  delivered: "Mark delivered",
  declined: "Decline",
  cancelled: "Cancel",
};

/**
 * Prizes an admin hands over themselves (a team lunch, extra PTO, a donation): no order to
 * place or parcel to ship, so the admin marks them redeemed in one step (ordered then delivered
 * in one transaction, spending the points once) and people see "Redeemed". Gift cards and
 * apparel keep their own steps.
 */
export const ONE_STEP_PRIZE_TYPES: readonly PrizeType[] = ["custom", "donation"];

export const REDEEM_LABEL = "Mark redeemed";
export const REDEEMED_LABEL = "Redeemed";
/** Shown under "Mark redeemed" (and "Mark ordered" on a gift card bought by hand). */
export const MANUAL_NOTE = "This needs to be done manually.";

export function redeemsInOneStep(type: PrizeType | null | undefined): boolean {
  return type !== null && type !== undefined && ONE_STEP_PRIZE_TYPES.includes(type);
}

type OneStepShape = Pick<Redemption, "denominationId" | "variantId"> & Partial<Pick<Redemption, "valueCents" | "shipping">> & { prizeType?: PrizeType };

/**
 * The same, from the redemption alone (for pages that don't load the prize): only custom prizes
 * and donations are redeemed without a gift card amount, a size and color, or an address.
 */
export function isOneStepRedemption(r: OneStepShape): boolean {
  // The admin list knows the prize type and deliberately never reads addresses.
  if (r.prizeType) return redeemsInOneStep(r.prizeType);
  // An any-amount gift card has no listed amount either, but it has a face value; a premium gift
  // has neither, but it ships (it always has an address).
  return r.denominationId === null && r.variantId === null && (r.valueCents ?? null) === null && (r.shipping ?? null) === null;
}

/** What people see for a status: "Redeemed" for a one-step prize that's done, else the usual label. */
export function statusLabel(r: OneStepShape & Partial<Pick<Redemption, "decidedBy">>, status: RedemptionStatus, showApprovalSource = false): string {
  if (showApprovalSource && status === "approved" && r.decidedBy === AUTO_APPROVER) return "Auto-approved";
  return status === "delivered" && isOneStepRedemption(r) ? REDEEMED_LABEL : STATUS_LABELS[status];
}

/** The tracker's steps: requested → approved → redeemed for one-step prizes, the full path otherwise. */
export function progressSteps(r: OneStepShape): readonly RedemptionStatus[] {
  return isOneStepRedemption(r) ? ["requested", "approved", "delivered"] : PROGRESS_STEPS;
}

export function isOpen(status: RedemptionStatus): boolean {
  return status !== "delivered" && status !== "declined" && status !== "cancelled";
}

export function canTransition(from: RedemptionStatus, to: RedemptionStatus): boolean {
  return NEXT_STATUSES[from].includes(to);
}

export interface TransitionEffect {
  /** Ledger entry the move adds (for the full redemption amount), if any. */
  ledger: Extract<LedgerKind, "release" | "spend"> | null;
  /** Return the reserved unit of stock (declines only). */
  restock: boolean;
}

export type TransitionPlan = ({ ok: true } & TransitionEffect) | { ok: false; message: string };

export function planTransition(from: RedemptionStatus, to: RedemptionStatus): TransitionPlan {
  if (!canTransition(from, to)) {
    if (to === "declined" && (from === "ordered" || from === "shipped" || from === "delivered")) {
      return {
        ok: false,
        message: `Cannot decline once the order is placed (it is ${from}); use a manual points adjustment instead`,
      };
    }
    return { ok: false, message: `Cannot move a redemption from ${from} to ${to}` };
  }
  if (to === "declined") return { ok: true, ledger: "release", restock: true };
  if (to === "ordered") return { ok: true, ledger: "spend", restock: false };
  return { ok: true, ledger: null, restock: false };
}

/** The timestamp field set when a redemption reaches `status`. */
export const STATUS_TIMESTAMP = {
  requested: "requestedAt",
  approved: "approvedAt",
  ordered: "orderedAt",
  shipped: "shippedAt",
  delivered: "deliveredAt",
  declined: "declinedAt",
  cancelled: "cancelledAt",
} as const satisfies Record<RedemptionStatus, string>;
