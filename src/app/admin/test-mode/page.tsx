import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { runCelebrationsAction, runRecapAction, runReminderAction, syncSlackUsersAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Test mode" };

export default async function TestModePage() {
  await requireAdminPage("/admin/test-mode");
  const timeZone = appTimezone();
  const today = toIsoDate(zonedDate(new Date(), timeZone));
  const settings = await (await getUserStore()).getSettings();

  return (
    <main>
      <h1>Test mode</h1>
      <p className="muted">
        Run the scheduled jobs right now instead of waiting for the cron. Pick a date to time-travel: the recap reports on
        the week before that date, and celebrations use that date as &quot;today&quot;. Runs from here always post (even if
        turned off or already posted) and don&apos;t affect the regular schedule.
      </p>
      {!settings.kudosChannelId ? <p className="notice">Pick a kudos channel in Settings first, or nothing will be posted.</p> : null}
      <div className="test-grid">
        <section className="card">
          <h2>📣 Weekly recap</h2>
          <p className="muted small">Posts the recap card to the kudos channel.</p>
          <ActionForm action={runRecapAction} submitLabel="Run weekly recap now">
            <label className="field">
              <span>Pretend today is</span>
              <input type="date" name="asOf" defaultValue={today} />
            </label>
          </ActionForm>
        </section>
        <section className="card">
          <h2>🎂 Celebrations</h2>
          <p className="muted small">Posts birthdays and work anniversaries (no DMs or points from here). Nothing is posted on a day with none.</p>
          <ActionForm action={runCelebrationsAction} submitLabel="Run celebrations now">
            <label className="field">
              <span>Pretend today is</span>
              <input type="date" name="asOf" defaultValue={today} />
            </label>
          </ActionForm>
        </section>
        <section className="card">
          <h2>🙌 Weekly reminder</h2>
          <p className="muted small">Posts the nudge to recognize someone, whatever the day (no DMs from here).</p>
          <ActionForm action={runReminderAction} submitLabel="Send reminder now">
            <label className="field">
              <span>Pretend today is</span>
              <input type="date" name="asOf" defaultValue={today} />
            </label>
          </ActionForm>
        </section>
        <section className="card">
          <h2>👥 Slack user sync</h2>
          <p className="muted small">Pulls everyone from the Slack workspace into People.</p>
          <ActionForm action={syncSlackUsersAction} submitLabel="Sync Slack users now" />
        </section>
      </div>
    </main>
  );
}
