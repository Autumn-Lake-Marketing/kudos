import { ActionForm } from "@/components/ActionForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getAdminDeps } from "@/lib/data";
import type { SlackChannel } from "@/lib/slack/client";
import { saveSettingsAction } from "../actions";

export const dynamic = "force-dynamic";

function ChannelField({ name, label, value, channels, optionalLabel }: { name: string; label: string; value: string | null; channels: SlackChannel[] | null; optionalLabel?: string }) {
  if (!channels) {
    return (
      <label className="field">
        <span>{label} (channel ID)</span>
        <input name={name} defaultValue={value ?? ""} placeholder="C0123456789" pattern="[CG][A-Z0-9]{6,}" />
      </label>
    );
  }
  const known = channels.some((c) => c.id === value);
  return (
    <label className="field">
      <span>{label}</span>
      <select name={name} defaultValue={value ?? ""}>
        <option value="">{optionalLabel ?? "Not set"}</option>
        {value && !known ? <option value={value}>{value} (not found in Slack)</option> : null}
        {channels.map((c) => (
          <option key={c.id} value={c.id}>
            #{c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export default async function SettingsPage() {
  await requireAdminPage("/admin/settings");
  const { store, slack } = await getAdminDeps();
  const settings = await store.getSettings();
  let channels: SlackChannel[] | null = null;
  let channelError: string | null = null;
  try {
    channels = await slack.listPublicChannels();
  } catch (error) {
    channelError = error instanceof Error ? error.message : String(error);
  }

  return (
    <main>
      <h1>Settings</h1>
      <section className="card">
        <h2>Slack channels</h2>
        {channelError ? (
          <p className="notice">Couldn&apos;t load channels from Slack ({channelError}). You can paste channel IDs instead.</p>
        ) : null}
        <ActionForm action={saveSettingsAction} submitLabel="Save settings" className="settings-form">
          <ChannelField name="kudosChannelId" label="Kudos channel" value={settings.kudosChannelId} channels={channels} />
          <p className="muted small">Kudos cards and the weekly recap are posted here. Private channels: invite the Kudos app first.</p>
          <ChannelField
            name="celebrationsChannelId"
            label="Celebrations channel"
            value={settings.celebrationsChannelId}
            channels={channels}
            optionalLabel="Same as the kudos channel"
          />
          <label className="check">
            <input type="checkbox" name="weeklyRecapEnabled" defaultChecked={settings.weeklyRecapEnabled} /> Post the weekly
            recognition recap (Sunday morning)
          </label>
          <label className="check">
            <input type="checkbox" name="celebrationsEnabled" defaultChecked={settings.celebrationsEnabled} /> Post birthdays and
            work anniversaries (every morning)
          </label>
        </ActionForm>
      </section>
      <section className="card">
        <h2>Schedule</h2>
        <p className="muted">
          Timezone: <strong>{appTimezone()}</strong> (set with the <code>KUDOS_TIMEZONE</code> env var). Weeks run Sunday to
          Saturday. Last recap posted for the week of <strong>{settings.lastRecapWeekStart ?? "never"}</strong>; last
          celebrations posted on <strong>{settings.lastCelebrationsDate ?? "never"}</strong>.
        </p>
      </section>
    </main>
  );
}
