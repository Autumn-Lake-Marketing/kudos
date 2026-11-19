import { saveRedemptionSettingsAction } from "@/app/admin/points-actions";
import { ActionForm } from "@/components/ActionForm";
import type { RedemptionApprovalMode } from "@/lib/domain/types";
import { formatUsd } from "@/lib/points/math";
import {
  APPROVAL_MODE_FOOTNOTE,
  APPROVAL_MODE_HELP,
  APPROVAL_MODE_LABELS,
  APPROVAL_MODES,
  ONLY_SUPER_ADMINS_APPROVALS_TEXT,
} from "@/lib/redemptions/approval-modes";

/**
 * Admin > Settings → Prize requests: how requests are approved and the Tremendous low balance
 * alert. Super admins and owners change them; everyone else sees them read-only.
 */
export function ApprovalModeCard({
  mode,
  threshold,
  canChange,
  tremendousOn,
}: {
  mode: RedemptionApprovalMode;
  threshold: number | null;
  canChange: boolean;
  tremendousOn: boolean;
}) {
  const alert = threshold === null ? "Off" : `Below ${formatUsd(threshold)}`;
  return (
    <section className="card">
      <h2>Prize requests</h2>
      {canChange ? (
        <ActionForm action={saveRedemptionSettingsAction} submitLabel="Save prize requests" className="settings-form">
          <fieldset className="mode-toggle">
            <legend className="visually-hidden">How prize requests are approved</legend>
            {APPROVAL_MODES.map((m) => (
              <label key={m} className="mode-option">
                <input type="radio" name="redemptionApprovalMode" value={m} defaultChecked={m === mode} />
                <span>
                  <strong>{APPROVAL_MODE_LABELS[m]}</strong>
                  <span className="muted small">{APPROVAL_MODE_HELP[m]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="muted small">{APPROVAL_MODE_FOOTNOTE}</p>
          <label className="field">
            <span>Low balance alert (USD)</span>
            <input name="lowBalanceThreshold" inputMode="decimal" placeholder="Off" defaultValue={threshold === null ? "" : threshold.toFixed(2)} />
          </label>
          <p className="muted small">
            Every admin gets one Slack DM when the Tremendous balance drops below this amount (checked after each gift card order and every
            morning), and again only after it&apos;s been topped up and drops again. Leave it empty to turn it off.
            {tremendousOn ? "" : " Tremendous ordering is off, so nothing is checked for now."}
          </p>
        </ActionForm>
      ) : (
        <>
          <p>
            <strong>{APPROVAL_MODE_LABELS[mode]}</strong>: {APPROVAL_MODE_HELP[mode]}
          </p>
          <p className="muted small">{APPROVAL_MODE_FOOTNOTE}</p>
          <p>
            Low balance alert: <strong>{alert}</strong>
          </p>
          <p className="muted small">{ONLY_SUPER_ADMINS_APPROVALS_TEXT}</p>
        </>
      )}
    </section>
  );
}
