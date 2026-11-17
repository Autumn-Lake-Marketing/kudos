import { setGivingModeAction } from "@/app/admin/points-actions";
import { ActionForm } from "@/components/ActionForm";
import type { GivingMode } from "@/lib/domain/types";
import { GIVING_MODE_HELP, GIVING_MODE_LABELS, GIVING_MODES } from "@/lib/points/giving";

/** What "OK" agrees to when switching the company giving mode. */
export function givingModeConfirm(mode: GivingMode): string {
  return mode === "admins_only"
    ? `Switch to ${GIVING_MODE_LABELS.admins_only.toLowerCase()}? Only admins and super admins will be able to give points. Everyone can still send kudos without points.`
    : `Switch to ${GIVING_MODE_LABELS.everyone.toLowerCase()}? Everyone will be able to give points within their limit.`;
}

/** The two-option toggle: admin-only or everyone (super admins and owners; others see it read-only). */
export function GivingModeCard({ mode, canChange }: { mode: GivingMode; canChange: boolean }) {
  return (
    <section className="card">
      <h2>Point giving</h2>
      {canChange ? (
        <ActionForm
          action={setGivingModeAction}
          submitLabel="Save point giving"
          className="settings-form"
          confirmByField={{ name: "givingMode", texts: Object.fromEntries(GIVING_MODES.filter((m) => m !== mode).map((m) => [m, givingModeConfirm(m)])) }}
        >
          <fieldset className="mode-toggle">
            <legend className="visually-hidden">Who can give points</legend>
            {GIVING_MODES.map((m) => (
              <label key={m} className="mode-option">
                <input type="radio" name="givingMode" value={m} defaultChecked={m === mode} />
                <span>
                  <strong>{GIVING_MODE_LABELS[m]}</strong>
                  <span className="muted small">{GIVING_MODE_HELP[m]}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </ActionForm>
      ) : (
        <>
          <p>
            <strong>{GIVING_MODE_LABELS[mode]}</strong>: {GIVING_MODE_HELP[mode]}
          </p>
          <p className="muted small">Only super admins can change the giving mode.</p>
        </>
      )}
    </section>
  );
}

