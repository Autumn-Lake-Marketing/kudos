import type { Redemption, RedemptionStatus } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { PROGRESS_STEPS, STATUS_LABELS, STATUS_TIMESTAMP } from "@/lib/points/redemptions";

export function StatusBadge({ status }: { status: RedemptionStatus }) {
  return <span className={`status-badge status-${status}`}>{STATUS_LABELS[status]}</span>;
}

/** requested → approved → ordered → shipped → delivered, with dates; a decline ends the line. */
export function StatusTracker({ redemption, timeZone }: { redemption: Redemption; timeZone: string }) {
  const declined = redemption.status === "declined";
  const reached = PROGRESS_STEPS.filter((s) => redemption[STATUS_TIMESTAMP[s]] !== null);
  const steps: RedemptionStatus[] = declined ? [...reached, "declined"] : [...PROGRESS_STEPS];
  const current = redemption.status;
  return (
    <ol className="tracker" aria-label="Request progress">
      {steps.map((step) => {
        const at = redemption[STATUS_TIMESTAMP[step]];
        // shipped is optional: skipped if it went straight from ordered to delivered.
        const skipped = step === "shipped" && !at && redemption.deliveredAt !== null;
        const state = step === current ? "current" : at ? "done" : skipped ? "skipped" : "todo";
        return (
          <li key={step} className={`tracker-step ${state}${step === "declined" ? " declined" : ""}`} aria-current={step === current ? "step" : undefined}>
            <span className="tracker-dot" aria-hidden="true" />
            <span className="tracker-label">{STATUS_LABELS[step]}</span>
            <span className="tracker-date">{at ? formatDate(at, timeZone) : skipped ? "Skipped" : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}
