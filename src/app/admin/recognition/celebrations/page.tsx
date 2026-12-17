import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { ChannelField } from "@/components/admin/ChannelField";
import { runCelebrationsAction, runReminderAction } from "@/app/admin/actions";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { MAX_CELEBRATION_POINTS } from "@/lib/celebrations/rewards";
import { upcomingCelebrations } from "@/lib/celebrations/upcoming";
import { appTimezone } from "@/lib/config";
import { getAdminDeps } from "@/lib/data";
import type { CelebrationPrefs } from "@/lib/domain/types";
import type { SlackChannel } from "@/lib/slack/client";
import { formatCalendarDate, zonedDate } from "@/lib/time/zoned";
import { nextReminderDate, WEEKDAY_NAMES } from "@/lib/reminders/schedule";
import { saveCelebrationSettingsAction, saveReminderSettingsAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Celebrations" };

const years = (n: number) => `${n} ${n === 1 ? "year" : "years"}`;

/**
 * Admin > Recognition > Celebrations (every admin): what's coming up in the next N days (people who
 * turned a post off are shown greyed, "not posted"), the celebration settings, the weekly
 * recognition reminder's settings (with the next send date), and test runs of both.
 * Celebration points are for owners and super admins only (regular admins don't see the fields),
 * and only while points are on.
 */
export default async function CelebrationsAdminPage() {
  const admin = await requireAdminPage("/admin/recognition/celebrations");
  const canSetPoints = canManageGiving(admin);
  const deps = await getAdminDeps();
  const store = deps.store;
  const timeZone = appTimezone();
  const [settings, dates, people, prefs] = await Promise.all([
    store.getSettings(),
    store.listCelebrations(),
    store.listPeople(),
    // A failed read shows a notice instead of a list that would call everyone "posted".
    store.listCelebrationPrefs().catch((): CelebrationPrefs[] | null => null),
  ]);
  const today = zonedDate(new Date(), timeZone);
  const upcoming = prefs ? upcomingCelebrations({ today, days: settings.celebrationUpcomingDays, dates, people, prefs }) : [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const nextReminder = nextReminderDate(new Date(), timeZone, settings);
  let channels: SlackChannel[] | null = null;
  try {
    channels = await deps.slack.listPublicChannels();
  } catch {
    // No token or Slack unreachable: a channel ID field instead.
  }

  return (
    <main>
      <h1>Celebrations</h1>
      <p className="muted">
        Birthdays (a month and a day, never a year) and work anniversaries are posted in Slack each morning. Dates come from teammates
        themselves, <Link href="/admin/people">Admin &gt; People</Link> and its CSV import. Anyone can turn their own posts off.
      </p>

      <div className="columns">
        <section className="card column">
          <h2>
            Coming up (next {settings.celebrationUpcomingDays} {settings.celebrationUpcomingDays === 1 ? "day" : "days"})
          </h2>
          {!settings.celebrationsEnabled ? <p className="notice">Celebrations are turned off, so nothing is posted.</p> : null}
          {!prefs ? (
            <p className="notice">Couldn&apos;t read who turned their posts off, so the list isn&apos;t shown. Reload the page to try again.</p>
          ) : upcoming.length === 0 ? (
            <p className="muted empty">No birthdays or work anniversaries coming up.</p>
          ) : (
            <ul className="celebration-list">
              {upcoming.map((u) => {
                const p = byId.get(u.personId);
                const who = p?.realName ?? p?.displayName ?? "Unknown";
                return (
                  <li key={`${u.personId}-${u.kind}`} className={u.posted ? undefined : "muted not-posted"}>
                    <span className="celebration-date">{formatCalendarDate(u.date, { weekday: "short", month: "short", day: "numeric" })}</span>{" "}
                    {u.kind === "birthday" ? (
                      <>
                        <span aria-hidden="true">🎂</span> {who}&apos;s birthday
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true">🎉</span> {who}: {years(u.years ?? 0)} with the team
                      </>
                    )}
                    {u.posted ? null : <span className="pill">Not posted (turned off)</span>}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="muted small">
            <Link href="/admin/people">Edit dates</Link> · <Link href="/admin/people">Import a CSV</Link>
          </p>
        </section>

        <section className="card column">
          <h2>Settings</h2>
          <ActionForm action={saveCelebrationSettingsAction} submitLabel="Save celebration settings" className="settings-form">
            <label className="check">
              <input type="checkbox" name="celebrationsEnabled" defaultChecked={settings.celebrationsEnabled} /> Post birthdays and work
              anniversaries
            </label>
            <ChannelField name="celebrationsChannelId" label="Channel" value={settings.celebrationsChannelId} channels={channels} optionalLabel="Same as the kudos channel" />
            <label className="check">
              <input type="checkbox" name="celebrationDmEnabled" defaultChecked={settings.celebrationDmEnabled} /> Also send the person a short DM
              on their day
            </label>
            <label className="field">
              <span>Days to show in Coming up</span>
              <input type="number" name="celebrationUpcomingDays" min={1} max={30} defaultValue={settings.celebrationUpcomingDays} required />
            </label>
            {canSetPoints && settings.pointsEnabled ? (
              <>
                <label className="field">
                  <span>Birthday points (0 = none)</span>
                  <input type="number" name="birthdayPoints" min={0} max={MAX_CELEBRATION_POINTS} defaultValue={settings.birthdayPoints} />
                </label>
                <label className="field">
                  <span>Work anniversary points (0 = none)</span>
                  <input type="number" name="anniversaryPoints" min={0} max={MAX_CELEBRATION_POINTS} defaultValue={settings.anniversaryPoints} />
                </label>
                <p className="muted small">Paid once a year per person, after the post goes out (also to people who turned their post off).</p>
              </>
            ) : null}
          </ActionForm>
        </section>
      </div>

      <section className="card" id="reminder">
        <h2>Weekly reminder</h2>
        <p className="muted">
          A post in Slack nudging everyone to recognize a teammate, with this week&apos;s kudos so far, a Give kudos button and (if you like)
          the coming week&apos;s celebrations. At most once a week.{" "}
          {nextReminder ? (
            <strong>Next: {formatCalendarDate(nextReminder, { weekday: "long", month: "short", day: "numeric" })}.</strong>
          ) : (
            <strong>It&apos;s turned off.</strong>
          )}
        </p>
        <ActionForm action={saveReminderSettingsAction} submitLabel="Save reminder settings" className="settings-form">
          <label className="check">
            <input type="checkbox" name="kudosReminderEnabled" defaultChecked={settings.kudosReminderEnabled} /> Send the weekly reminder
          </label>
          <label className="field">
            <span>Day ({timeZone} time)</span>
            <select name="kudosReminderWeekday" defaultValue={String(settings.kudosReminderWeekday)}>
              {WEEKDAY_NAMES.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <ChannelField name="kudosReminderChannelId" label="Channel" value={settings.kudosReminderChannelId} channels={channels} optionalLabel="Same as the kudos channel" />
          <label className="check">
            <input type="checkbox" name="kudosReminderIncludeUpcoming" defaultChecked={settings.kudosReminderIncludeUpcoming} /> Include the coming
            week&apos;s birthdays and work anniversaries (people who turned their posts off are left out)
          </label>
          <label className="check">
            <input type="checkbox" name="kudosReminderDmEnabled" defaultChecked={settings.kudosReminderDmEnabled} /> Also DM teammates who
            haven&apos;t given kudos this week
          </label>
        </ActionForm>
      </section>

      <section className="card">
        <h2>Try it</h2>
        <p className="muted">
          Posts the message now, whatever the day. Test runs don&apos;t count as that day&apos;s or week&apos;s post, never pay points and send
          no DMs.
        </p>
        <ActionForm action={runCelebrationsAction} submitLabel="Run celebrations now" variant="secondary" className="inline-form">
          <label className="field">
            <span>Pretend today is (optional)</span>
            <input type="date" name="asOf" />
          </label>
        </ActionForm>
        <ActionForm action={runReminderAction} submitLabel="Send reminder now" variant="secondary" className="inline-form">
          <label className="field">
            <span>Pretend today is (optional)</span>
            <input type="date" name="asOf" />
          </label>
        </ActionForm>
      </section>
    </main>
  );
}
