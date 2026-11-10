/**
 * The redemption status machine (mirrors transition_redemption() in Postgres):
 *
 *   requested → approved → ordered → shipped → delivered
 *        ↘          ↘                  (shipped is optional: ordered → delivered)
 *         declined   declined
 *
 * Points: held on request; approved keeps the hold; declined returns it; ordered turns it into
 * a final spend; shipped and delivered never charge again. No decline after ordered.
 */
import type { LedgerKind, RedemptionStatus } from "@/lib/domain/types";

export const REDEMPTION_STATUSES: readonly RedemptionStatus[] = ["requested", "approved", "ordered", "shipped", "delivered", "declined"];

/** The happy path, for progress trackers. */
export const PROGRESS_STEPS: readonly RedemptionStatus[] = ["requested", "approved", "ordered", "shipped", "delivered"];

export const NEXT_STATUSES: Readonly<Record<RedemptionStatus, readonly RedemptionStatus[]>> = {
  requested: ["approved", "declined"],
  approved: ["ordered", "declined"],
  ordered: ["shipped", "delivered"],
  shipped: ["delivered"],
  delivered: [],
  declined: [],
};

export const STATUS_LABELS: Readonly<Record<RedemptionStatus, string>> = {
  requested: "Requested",
  approved: "Approved",
  ordered: "Ordered",
  shipped: "Shipped",
  delivered: "Delivered",
  declined: "Declined",
};

/** Labels for the admin's buttons. */
export const ACTION_LABELS: Readonly<Record<RedemptionStatus, string>> = {
  requested: "Request",
  approved: "Approve",
  ordered: "Mark ordered",
  shipped: "Mark shipped",
  delivered: "Mark delivered",
  declined: "Decline",
};

export function isOpen(status: RedemptionStatus): boolean {
  return status !== "delivered" && status !== "declined";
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
} as const satisfies Record<RedemptionStatus, string>;
