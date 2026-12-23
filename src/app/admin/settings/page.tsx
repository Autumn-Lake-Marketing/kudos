import type { Metadata } from "next";
import { rateRuleText } from "@/lib/points/amounts";
import { ActionForm } from "@/components/ActionForm";
import { ApprovalModeCard } from "@/components/admin/ApprovalModeCard";
import { GivingModeCard } from "@/components/admin/GivingModeCard";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import Link from "next/link";
import { moreSettings } from "@/lib/nav/sidebar";
import { appTimezone } from "@/lib/config";
import { getAdminDeps } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { providerEnv, providerStatuses } from "@/lib/fulfillment/registry";
import { TremendousGiftCardProvider } from "@/lib/fulfillment/tremendous/provider";
import { ALLOWANCE_PERIODS, PERIOD_LABELS } from "@/lib/points/giving";
import { formatUsd, monthWindow, spendEstimate } from "@/lib/points/math";
import type { SlackChannel } from "@/lib/slack/client";
import { ChannelField } from "@/components/admin/ChannelField";
import { saveSettingsAction, saveSurveySettingsAction } from "../actions";
import { MAX_MIN_RESPONSES, MIN_RESPONSES_FLOOR } from "@/lib/surveys/rules";
import { resetAllowancesAction, savePointsSettingsAction } from "../points-actions";
import { saveGifSettingsAction } from "../recognition/gif-actions";
import { CuratedGifManager } from "@/components/admin/CuratedGifManager";
import { MAX_ANNOUNCEMENT_GIFS } from "@/lib/data/store";
import { GIF_SERVICE_STATUS_TEXT, gifEnv, gifServiceStatus } from "@/lib/gifs/provider";
import { ANNOUNCEMENT_KINDS, ANNOUNCEMENT_LABELS } from "@/lib/gifs/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const admin = await requireAdminPage("/admin/settings");
  // Point giving, limits, resets and how prize requests are approved: super admins and owners only.
  // A regular admin doesn't see those sections at all (the rest of Settings is theirs too).
  const canChangeLimits = canManageGiving(admin);
  const deps = await getAdminDeps();
  const store = deps.store;
  const settings = await store.getSettings();
  const [gifSettings, announcementGifs] = await Promise.all([store.getGifSettings(), store.listCuratedGifs({ kind: "announcement" }, { includeInactive: true })]);
  // Never the key: only whether a GIF service is off, connected, or chosen with no key.
  const gifStatus = GIF_SERVICE_STATUS_TEXT[gifServiceStatus(gifEnv())];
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
    // Built here, so a missing SLACK_BOT_TOKEN only costs the channel list.
    channels = await deps.slack.listPublicChannels();
  } catch (error) {
    channelError = error instanceof Error ? error.message : String(error);
  }

  return (
    <main>
      <h1>Settings</h1>
      {/* The settings pages that aren't in the sidebar (Point giving: owners and super admins only). */}
      <nav className="card" aria-labelledby="more-settings-title">
        <h2 id="more-settings-title">More settings</h2>
        <ul className="more-settings">
          {moreSettings(admin.access).map((i) => (
            <li key={i.href}>
              <Link href={i.href}>{i.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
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
      <section className="card" id="gifs">
        <h2>GIFs</h2>
        <p className="muted">
          People pick a GIF from the kudos type&apos;s own GIFs (Admin → Recognition → Kudos types); it&apos;s posted under the card and in the DMs. No GIF is
          picked unless they choose one.
        </p>
        <p className="result small" role="status">
          {gifStatus}
        </p>
        <ActionForm action={saveGifSettingsAction} submitLabel="Save GIF settings" className="settings-form">
          <label className="check">
            <input type="checkbox" name="gifsEnabled" defaultChecked={gifSettings.gifsEnabled} /> GIFs in the Give kudos form
          </label>
          <label className="check">
            <input type="checkbox" name="matchMessage" defaultChecked={gifSettings.matchMessage} /> Match my message (a few words from the message help find GIFs;
            only used if a GIF service is turned on)
          </label>
          <fieldset>
            <legend>A GIF on Kudos&apos;s own posts (one of the GIFs below, never the same one twice in a row)</legend>
            {ANNOUNCEMENT_KINDS.map((k) => (
              <label key={k} className="check">
                <input type="checkbox" name={`announce_${k}`} defaultChecked={gifSettings.announce[k]} /> {ANNOUNCEMENT_LABELS[k]}
              </label>
            ))}
            <p className="muted small">Used only while there are GIFs below. No GIFs: the posts go out as they are.</p>
          </fieldset>
        </ActionForm>
      </section>
      <CuratedGifManager
        owner="announcement"
        gifs={announcementGifs}
        urlOf={(g) => store.curatedGifUrl(g)}
        max={MAX_ANNOUNCEMENT_GIFS}
        title="GIFs for Kudos's own posts"
        intro="One of these, picked at random, goes above the buttons on the posts switched on above (reminders, the recap, celebrations, challenge and survey announcements)."
      />
      <section className="card" id="surveys">
        <h2>Surveys</h2>
        <ActionForm action={saveSurveySettingsAction} submitLabel="Save survey settings" className="settings-form">
          <label className="check">
            <input type="checkbox" name="surveysEnabled" defaultChecked={settings.surveysEnabled} /> Surveys are on
          </label>
          <p className="muted small">Off: nothing is sent, nobody can answer, and Slack and the Feedback page don&apos;t mention surveys. Admin → Surveys keeps everything.</p>
          <label className="field">
            <span>Anonymous results show once a round closes with at least this many answers</span>
            <input name="surveyMinResponses" type="number" inputMode="numeric" min={MIN_RESPONSES_FLOOR} max={MAX_MIN_RESPONSES} required defaultValue={settings.surveyMinResponses} />
          </label>
          <p className="muted small">Never fewer than {MIN_RESPONSES_FLOOR}, so nobody&apos;s answers can be picked out. Attributed surveys always show.</p>
          <ChannelField name="surveysChannelId" label="Post survey announcements in" value={settings.surveysChannelId} channels={channels} optionalLabel="The kudos channel" />
          <p className="muted small">Only for surveys set to also post in a channel. Everyone it&apos;s for gets a DM either way.</p>
        </ActionForm>
      </section>
      {canChangeLimits ? (
        <div id="point-giving">
          <GivingModeCard mode={settings.givingMode} />
        </div>
      ) : null}
      <section className="card">
        <h2>Points &amp; prizes</h2>
        <p className="muted small">
          Monthly spend estimate: <strong>{formatUsd(estimate.dollars)}</strong> ({estimate.points.toLocaleString("en-US")} points spent on
          placed orders this month, at {rateRuleText(settings.dollarsPerPoint) ?? "no point value"}). A planning estimate, not a payment.
        </p>
        <ActionForm action={savePointsSettingsAction} submitLabel="Save points settings" className="settings-form">
          <label className="check">
            <input type="checkbox" name="pointsEnabled" defaultChecked={settings.pointsEnabled} /> Points and the prize shop are on
          </label>
          <p className="muted small">Off: kudos work exactly as before; the shop, balances and point pickers are hidden and attaching points is refused.</p>
          {canChangeLimits ? (
            <>
              <label className="field">
                <span>Giving points, for anyone without their own setting</span>
                <select name="givingEnabledDefault" defaultValue={settings.givingEnabledDefault ? "on" : "off"}>
                  <option value="on">On: everyone can add points to kudos</option>
                  <option value="off">Off: only people you turn on in Points</option>
                </select>
              </label>
              <label className="field">
                <span>Default giving allowance (points per person, per reset)</span>
                <input name="monthlyAllowance" inputMode="numeric" pattern="[0-9]*" required defaultValue={settings.monthlyAllowance} />
              </label>
              <label className="field">
                <span>Allowances reset</span>
                <select name="allowancePeriod" defaultValue={settings.allowancePeriod}>
                  {ALLOWANCE_PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {PERIOD_LABELS[p]}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted small">
                In {appTimezone()}. Unused points don&apos;t roll over. Set a different amount, reset period or on/off for one person in
                Admin → Points.{settings.givingMode === "admins_only" ? " With admin-only point giving, these apply to admins only." : ""}
              </p>
            </>
          ) : null}
          <label className="field">
            <span>Point options when giving kudos</span>
            <input name="pointOptions" required defaultValue={settings.pointOptions.join(", ")} />
          </label>
          <p className="muted small">Comma-separated; 0 (no points) is always included.</p>
          <label className="field">
            <span>Value of one point in US dollars (0.10 = 10 points = $1; prices gift cards and the budget estimate)</span>
            <input name="dollarsPerPoint" inputMode="decimal" required defaultValue={settings.dollarsPerPoint.toFixed(4).replace(/0{1,2}$/, "")} />
          </label>
          <label className="check">
            <input type="checkbox" name="leaderboardEnabled" defaultChecked={settings.leaderboardEnabled} /> Show the points leaderboard
          </label>
          <ChannelField
            name="fulfillmentChannelId"
            label="Announce new prize requests in"
            value={settings.fulfillmentChannelId}
            channels={channels}
            optionalLabel="Nowhere: admins get a DM each"
          />
          <p className="muted small">
            Admins get a Slack DM about each new request either way (unless requests are approved automatically without DMs); a channel
            adds one more message there.
          </p>
        </ActionForm>
      </section>
      {canChangeLimits ? (
        <>
          <ApprovalModeCard mode={settings.redemptionApprovalMode} threshold={settings.lowBalanceThreshold} tremendousOn={tremendous.isEnabled()} />
          <section className="card">
            <h2>Reset allowances</h2>
            <p className="muted small">
              Gives everyone a fresh giving allowance starting now (points already given stay given). With the{" "}
              <em>Manual</em> reset period, this is the only way allowances reset.
              {settings.allowanceResetAt ? ` Last reset: ${formatDateTime(settings.allowanceResetAt, appTimezone())}.` : ""}
            </p>
            <ActionForm action={resetAllowancesAction} submitLabel="Reset allowances now" variant="secondary" />
          </section>
        </>
      ) : null}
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
          celebrations posted on <strong>{settings.lastCelebrationsDate ?? "never"}</strong>; last weekly reminder sent for the week of{" "}
          <strong>{settings.lastKudosReminderWeekStart ?? "never"}</strong> (<a href="/admin/recognition/celebrations#reminder">reminder settings</a>).
        </p>
      </section>
    </main>
  );
}
