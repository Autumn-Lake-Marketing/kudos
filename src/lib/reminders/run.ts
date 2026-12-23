import { isCountedPerson } from "@/lib/awards/rules";
import { upcomingCelebrations } from "@/lib/celebrations/upcoming";
import type { KudosStore } from "@/lib/data/store";
import type { Person, Settings } from "@/lib/domain/types";
import type { JobResult } from "@/lib/recap/run";
import type { WeekWindow } from "@/lib/recap/week";
import type { Block, SlackClient } from "@/lib/slack/client";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { kudosReminderCard, kudosReminderDm } from "./card";
import { isReminderDay, reminderWeek, WEEKDAY_NAMES } from "./schedule";
import { announcementGif, postWithGif } from "@/lib/gifs/announce";

/** The reminder's upcoming window (today and the next six days). */
export const REMINDER_UPCOMING_DAYS = 7;
/** DMs sent at the same time (a few hundred finish well inside the route's 60 seconds). */
export const REMINDER_DM_POOL = 8;

export type ReminderResult = JobResult & { dms?: number; errors?: string[] };

type Deps = { store: KudosStore; slack: SlackClient };

/**
 * The weekly recognition reminder. The cron runs daily and posts only when today (in
 * KUDOS_TIMEZONE) is settings.kudosReminderWeekday, at most once per local week: the week's start
 * date is claimed first (`last_kudos_reminder_week_start`, a conditional update) and given back if
 * posting fails, so a retry the same day posts and a weekday changed mid-week never sends a second
 * one. If the opt-outs can't be read, nothing is posted and the week is given back (an opt-out is
 * never ignored).
 *
 * After the post, with kudosReminderDmEnabled, one DM to each counted teammate who gave no kudos
 * since the week started, a few at a time. Each DM is claimed with a 5-minute lease
 * (kudos_claim_reminder_dm()) and marked sent once Slack takes it; a refused DM gives its lease
 * back at once and one a cut-off run left behind expires. Every later cron run of that week, and
 * the first day of the next week (so a Saturday reminder too; not when that day is the reminder
 * day), sends what's left, but only for a week whose DMs are owed: saved right after its post went
 * out with DMs on (lastKudosReminderDmWeekStart), or that already has DM rows (no DMs for a week
 * whose post never went out, or whose DMs were switched on afterwards).
 *
 * `force` ("Send reminder now", test mode) posts whatever the day, never touches the marker and
 * sends no DMs.
 */
export async function runKudosReminder(deps: Deps, options: { now: Date; timeZone: string; force?: boolean }): Promise<ReminderResult> {
  const settings = await deps.store.getSettings();
  if (!settings.kudosReminderEnabled && !options.force) return { status: "skipped", detail: "The weekly reminder is turned off in settings." };
  const channel = settings.kudosReminderChannelId ?? settings.kudosChannelId;
  if (!channel) return { status: "skipped", detail: "No reminder or kudos channel is configured." };
  const weekday = settings.kudosReminderWeekday;
  const week = reminderWeek(options.now, options.timeZone);
  const errors: string[] = [];
  let dms = 0;
  const extra = () => ({ ...(dms ? { dms } : {}), ...(errors.length ? { errors } : {}) });

  // The DMs a run didn't get to, for the week whose reminder went out with DMs on. On the reminder
  // day itself last week's leftovers are skipped: this week's DMs reach the same people, and the
  // week's post must not wait behind them.
  const reminderDay = isReminderDay(options.now, options.timeZone, weekday);
  if (!options.force && settings.kudosReminderDmEnabled) dms += await resumeDms(deps, settings, week, reminderDay, options, errors);

  if (!options.force && !reminderDay) {
    return { status: "skipped", detail: `The reminder goes out on ${WEEKDAY_NAMES[weekday] ?? "its day"}s.`, ...extra() };
  }
  const already = `The reminder for the week of ${week.key} was already sent.`;
  if (settings.lastKudosReminderWeekStart === week.key && !options.force) return { status: "skipped", detail: already, ...extra() };
  if (!options.force && !(await deps.store.claimRunMarker("lastKudosReminderWeekStart", week.key))) return { status: "skipped", detail: already, ...extra() };
  const release = () => (options.force ? Promise.resolve() : deps.store.releaseRunMarker("lastKudosReminderWeekStart", week.key, settings.lastKudosReminderWeekStart));

  let card: { text: string; blocks: Block[] };
  let posted: { channel: string; ts: string };
  let people: Person[];
  let givers: Set<string>;
  try {
    const [kudos, everyone] = await Promise.all([deps.store.listKudos({ from: week.start, to: options.now }), deps.store.listPeople()]);
    people = everyone;
    givers = new Set(kudos.map((k) => k.giverId));
    let upcoming: ReturnType<typeof upcomingCelebrations> = [];
    if (settings.kudosReminderIncludeUpcoming && settings.celebrationsEnabled) {
      // No catch on the opt-outs: if they can't be read, nothing is posted and the week is given back.
      const [dates, prefs] = await Promise.all([deps.store.listCelebrations(), deps.store.listCelebrationPrefs()]);
      upcoming = upcomingCelebrations({ today: zonedDate(options.now, options.timeZone), days: REMINDER_UPCOMING_DAYS, dates, people, prefs }).filter((u) => u.posted);
    }
    card = kudosReminderCard({ kudosThisWeek: kudos.length, upcoming, people: new Map(people.map((p) => [p.id, p])) });
    posted = await postWithGif(deps.slack, { channel, ...card }, await announcementGif(deps.store, "reminder"));
  } catch (error) {
    await release();
    throw error;
  }

  if (settings.kudosReminderDmEnabled && !options.force) {
    // Saved before any DM, so later runs know this week's DMs are owed even if none got claimed here.
    const owed = () => deps.store.updateSettings({ lastKudosReminderDmWeekStart: week.key });
    await owed()
      .catch(() => owed())
      .catch((error: unknown) => errors.push(`dm week: ${error instanceof Error ? error.name : typeof error}`));
    dms += await sendDms(deps, week, people, givers, errors);
  }
  return { status: "posted", detail: `Posted the weekly reminder for the week of ${week.key}.`, channel: posted.channel, ts: posted.ts, message: card, ...extra() };
}

/**
 * Sends what's left for the week whose reminder went out with DMs on: this week, or last week on
 * the first day of this one (not when that's the reminder day). Only for a week whose DMs are owed
 * (lastKudosReminderDmWeekStart, saved right after its post) or that already has DM rows; who gave
 * kudos is read again for that week.
 */
async function resumeDms(deps: Deps, settings: Settings, week: WeekWindow, reminderDay: boolean, options: { now: Date; timeZone: string }, errors: string[]): Promise<number> {
  const marker = settings.lastKudosReminderWeekStart;
  if (!marker) return 0;
  const previous = reminderWeek(new Date(week.start.getTime() - 1), options.timeZone);
  const firstDay = toIsoDate(zonedDate(options.now, options.timeZone)) === week.key;
  const target = marker === week.key ? week : marker === previous.key && firstDay && !reminderDay ? previous : null;
  if (!target) return 0;
  try {
    if (settings.lastKudosReminderDmWeekStart !== target.key && (await deps.store.listReminderDms(target.key)).length === 0) return 0;
    const [kudos, people] = await Promise.all([deps.store.listKudos({ from: target.start, to: options.now < target.end ? options.now : target.end }), deps.store.listPeople()]);
    return await sendDms(deps, target, people, new Set(kudos.map((k) => k.giverId)), errors);
  } catch (error) {
    errors.push(`dm resume: ${error instanceof Error ? error.name : typeof error}`);
    return 0;
  }
}

/**
 * One DM to each counted teammate who gave no kudos that week and hasn't had it, REMINDER_DM_POOL
 * at a time: claimed (a 5-minute lease), sent, then marked sent; a refused one gives its lease
 * back. Returns how many were sent.
 */
async function sendDms(deps: Deps, week: WeekWindow, people: Person[], givers: ReadonlySet<string>, errors: string[]): Promise<number> {
  let done: Set<string>;
  try {
    // Twice: one hiccup here shouldn't skip the whole round (a later run would send it anyway).
    const rows = await deps.store.listReminderDms(week.key).catch(() => deps.store.listReminderDms(week.key));
    done = new Set(rows.filter((r) => r.sent).map((r) => r.personId));
  } catch (error) {
    errors.push(`dm list: ${error instanceof Error ? error.name : typeof error}`);
    return 0;
  }
  const todo = people.filter((p) => isCountedPerson(p) && p.slackUserId && !givers.has(p.id) && !done.has(p.id));
  // One GIF for this run's DMs (when the reminder DMs' GIF switch is on and there are GIFs).
  const gif = todo.length > 0 ? await announcementGif(deps.store, "reminder_dm") : null;
  let sent = 0;
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++]!;
      try {
        if (!(await deps.store.claimReminderDm(week.key, p.id))) continue;
      } catch (error) {
        errors.push(`dm claim ${p.id}: ${error instanceof Error ? error.name : typeof error}`);
        continue;
      }
      try {
        await postWithGif(deps.slack, { channel: p.slackUserId!, ...kudosReminderDm() }, gif);
      } catch (error) {
        errors.push(`dm ${p.id}: ${error instanceof Error ? error.name : typeof error}`);
        await deps.store.releaseReminderDm(week.key, p.id).catch(() => undefined);
        continue;
      }
      sent += 1;
      // Twice, so one database hiccup doesn't leave a sent DM looking unsent (its lease would let it go again).
      await deps.store.markReminderDmSent(week.key, p.id).catch(() => deps.store.markReminderDmSent(week.key, p.id)).catch((error: unknown) => {
        errors.push(`dm mark ${p.id}: ${error instanceof Error ? error.name : typeof error}`);
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(REMINDER_DM_POOL, todo.length) }, worker));
  return sent;
}
