import { saveRequestNotificationsAction } from "@/app/admin/overview/actions";
import { ActionForm } from "@/components/ActionForm";
import type { NotificationPrefs } from "@/lib/domain/types";
import { EMAIL_STATUS_TEXT, type EmailStatus } from "@/lib/email/mailer";

/**
 * Admin → Overview: the signed-in person's own "new request" notifications (Slack DM, email; both
 * on until they change them). For admins and rewards managers.
 */
export function RequestNotificationsCard({ prefs, emailStatus, hasSlack }: { prefs: Pick<NotificationPrefs, "requestSlack" | "requestEmail">; emailStatus: EmailStatus; hasSlack: boolean }) {
  return (
    <section className="card" aria-labelledby="notifications-title">
      <h2 id="notifications-title">Request notifications</h2>
      <p className="muted small">
        When someone requests a reward (and again if it still needs action a day later), everyone who handles requests hears about it, except
        whoever asked. Choose how it reaches you.
      </p>
      <ActionForm action={saveRequestNotificationsAction} submitLabel="Save" variant="secondary" className="settings-form">
        <label className="check">
          <input type="checkbox" name="requestSlack" defaultChecked={prefs.requestSlack} /> Slack DM
        </label>
        {hasSlack ? null : <p className="muted small">Your Kudos account isn&apos;t linked to Slack yet, so Slack DMs can&apos;t reach you.</p>}
        <label className="check">
          <input type="checkbox" name="requestEmail" defaultChecked={prefs.requestEmail} /> Email
        </label>
        <p className="muted small">{EMAIL_STATUS_TEXT[emailStatus]}</p>
      </ActionForm>
    </section>
  );
}
