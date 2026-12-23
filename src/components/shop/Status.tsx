import type { Redemption, RedemptionStatus } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { progressSteps, STATUS_TIMESTAMP, statusLabel } from "@/lib/points/redemptions";

/** The status, in words ("Redeemed" for a custom prize or donation that's done). */
export function StatusBadge({ redemption, showApprovalSource = false }: { showApprovalSource?: boolean; redemption: Pick<Redemption, "status" | "denominationId" | "variantId" | "valueCents"> & Partial<Pick<Redemption, "decidedBy">> }) {
  return <span className={`status-badge status-${redemption.status}`}>{statusLabel(redemption, redemption.status, showApprovalSource)}</span>;
}

/**
 * requested → approved → ordered → shipped → delivered, with dates (requested → approved →
 * redeemed for a custom prize or donation); a decline or a cancel ends the line.
 */
export function StatusTracker({ redemption, timeZone, showApprovalSource = false }: { showApprovalSource?: boolean; redemption: Redemption; timeZone: string }) {
  const ended = redemption.status === "declined" || redemption.status === "cancelled";
  const path = progressSteps(redemption);
  const reached = path.filter((s) => redemption[STATUS_TIMESTAMP[s]] !== null);
  const steps: RedemptionStatus[] = ended ? [...reached, redemption.status] : [...path];
  const current = redemption.status;
  return (
    <ol className="tracker" aria-label="Request progress">
      {steps.map((step) => {
        const at = redemption[STATUS_TIMESTAMP[step]];
        // shipped is optional: skipped if it went straight from ordered to delivered.
        const skipped = step === "shipped" && !at && redemption.deliveredAt !== null;
        const state = step === current ? "current" : at ? "done" : skipped ? "skipped" : "todo";
        return (
          <li key={step} className={`tracker-step ${state}${step === "declined" || step === "cancelled" ? " declined" : ""}`} aria-current={step === current ? "step" : undefined}>
            <span className="tracker-dot" aria-hidden="true" />
            <span className="tracker-label">{statusLabel(redemption, step, showApprovalSource)}</span>
            <span className="tracker-date">{at ? formatDate(at, timeZone) : skipped ? "Skipped" : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}
