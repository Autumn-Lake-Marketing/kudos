import { ActionForm } from "@/components/ActionForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getAdminDeps } from "@/lib/data";
import { providerEnv, providerStatuses } from "@/lib/fulfillment/registry";
import { TremendousGiftCardProvider } from "@/lib/fulfillment/tremendous/provider";
import { formatUsd, monthWindow, spendEstimate } from "@/lib/points/math";
import type { SlackChannel } from "@/lib/slack/client";
import { saveSettingsAction } from "../actions";
import { savePointsSettingsAction } from "../points-actions";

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
  const month = monthWindow(new Date(), appTimezone());
  const estimate = spendEstimate(await store.listLedger({ kinds: ["spend"], from: month.start, to: month.end }), month, settings.dollarsPerPoint);
  // One cheap GET when Tremendous is on; nothing at all when it's off.
  const tremendous = new TremendousGiftCardProvider(providerEnv());
  let balance: string | null = null;
  if (tremendous.isEnabled()) {
    try {
      const b = await tremendous.balance();
      const amount = b.amount === null ? "unknown" : b.currency === "USD" ? formatUsd(b.amount) : `${b.amount.toLocaleString("en-US")} ${b.currency}`;
      balance = `${amount} available (funding source ${b.fundingSourceId}, ${b.method.replace(/_/g, " ")}).`;
    } catch (error) {
      balance = `Couldn't read the balance: ${error instanceof Error ? error.message : "unknown error"}`;
    }
  }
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
        <h2>Points &amp; prizes</h2>
        <p className="muted small">
          Monthly spend estimate: <strong>{formatUsd(estimate.dollars)}</strong> ({estimate.points.toLocaleString("en-US")} points spent on
          placed orders this month × {formatUsd(settings.dollarsPerPoint)}). A planning estimate, not a payment.
        </p>
        <ActionForm action={savePointsSettingsAction} submitLabel="Save points settings" className="settings-form">
          <label className="check">
            <input type="checkbox" name="pointsEnabled" defaultChecked={settings.pointsEnabled} /> Points and the prize shop are on
          </label>
          <p className="muted small">Off: kudos work exactly as before; the shop, balances and point pickers are hidden and attaching points is refused.</p>
          <label className="field">
            <span>Monthly giving allowance (points per person)</span>
            <input name="monthlyAllowance" inputMode="numeric" pattern="[0-9]*" required defaultValue={settings.monthlyAllowance} />
          </label>
          <p className="muted small">Resets on the 1st of each month ({appTimezone()}). Unused points don&apos;t roll over.</p>
          <label className="field">
            <span>Point options when giving kudos</span>
            <input name="pointOptions" required defaultValue={settings.pointOptions.join(", ")} />
          </label>
          <p className="muted small">Comma-separated; 0 (no points) is always included.</p>
          <label className="field">
            <span>Value of one point (USD, for the budget estimate)</span>
            <input name="dollarsPerPoint" inputMode="decimal" required defaultValue={settings.dollarsPerPoint.toFixed(2)} />
          </label>
          <label className="check">
            <input type="checkbox" name="leaderboardEnabled" defaultChecked={settings.leaderboardEnabled} /> Show the points leaderboard
          </label>
          <ChannelField
            name="fulfillmentChannelId"
            label="Announce new prize requests in"
            value={settings.fulfillmentChannelId}
            channels={channels}
            optionalLabel="Nowhere: DM each admin instead"
          />
        </ActionForm>
      </section>
      <section className="card">
        <h2>Fulfillment providers</h2>
        <p className="muted small">
          Fulfillment is manual by default. With <code>KUDOS_TREMENDOUS_ENABLED=1</code>, gift cards are bought through Tremendous (its
          sandbox, with test money, unless <code>KUDOS_TREMENDOUS_BASE_URL</code> points elsewhere) and the gift card link is sent to the
          person. The print-on-demand adapter is a stub that places no orders. These are env settings in Vercel; see the README before
          changing anything here.
        </p>
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Status</th>
              <th>Settings present</th>
            </tr>
          </thead>
          <tbody>
            {providerStatuses().map((p) => (
              <tr key={p.id}>
                <td>{p.label}</td>
                <td>{p.id === "manual" ? "On (default)" : !p.enabled ? "Off" : p.id === "tremendous" ? "On: gift cards are ordered here" : "Flag on, stub only"}</td>
                <td className="small">
                  {Object.keys(p.configured).length === 0
                    ? "Nothing needed"
                    : Object.entries(p.configured)
                        .map(([name, present]) => `${name}: ${present ? "set" : name === "KUDOS_TREMENDOUS_BASE_URL" ? "empty (sandbox)" : "empty"}`)
                        .join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {balance ? (
          <p className="small">
            <strong>{tremendous.label}:</strong> {balance}
          </p>
        ) : null}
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
