import { isCountedPerson } from "@/lib/awards/rules";
import { upcomingCelebrations } from "@/lib/celebrations/upcoming";
import type { KudosStore } from "@/lib/data/store";
import type { Person } from "@/lib/domain/types";
import type { JobResult } from "@/lib/recap/run";
import type { WeekWindow } from "@/lib/recap/week";
import type { Block, SlackClient } from "@/lib/slack/client";
import { zonedDate } from "@/lib/time/zoned";
import { kudosReminderCard, kudosReminderDm } from "./card";
import { isReminderDay, reminderWeek, WEEKDAY_NAMES } from "./schedule";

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
 * since the week started, a few at a time. Each DM is claimed first (kudos_reminder_dms: one per
 * person per week, however many runs try) and its claim given back if it fails. A later day of the
 * same week (not the reminder day, so never while a post may still be going out) sends the DMs a
 * run that was cut off or failed didn't.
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

  if (!options.force && !isReminderDay(options.now, options.timeZone, weekday)) {
    const notToday = { status: "skipped", detail: `The reminder goes out on ${WEEKDAY_NAMES[weekday] ?? "its day"}s.` } as const;
    // This week's reminder went out on an earlier day: send any DMs a run didn't get to.
    if (!settings.kudosReminderDmEnabled || settings.lastKudosReminderWeekStart !== week.key) return notToday;
    const errors: string[] = [];
    const [kudos, people] = await Promise.all([deps.store.listKudos({ from: week.start, to: options.now }), deps.store.listPeople()]);
    const dms = await sendDms(deps, week, people, new Set(kudos.map((k) => k.giverId)), errors);
    return { ...notToday, ...(dms ? { dms } : {}), ...(errors.length ? { errors } : {}) };
  }

  const already = { status: "skipped", detail: `The reminder for the week of ${week.key} was already sent.` } as const;
  if (settings.lastKudosReminderWeekStart === week.key && !options.force) return already;
  if (!options.force && !(await deps.store.claimRunMarker("lastKudosReminderWeekStart", week.key))) return already;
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
    posted = await deps.slack.postMessage({ channel, ...card });
  } catch (error) {
    await release();
    throw error;
  }

  let dms = 0;
  const errors: string[] = [];
  if (settings.kudosReminderDmEnabled && !options.force) dms = await sendDms(deps, week, people, givers, errors);
  return {
    status: "posted",
    detail: `Posted the weekly reminder for the week of ${week.key}.`,
    channel: posted.channel,
    ts: posted.ts,
    message: card,
    ...(dms ? { dms } : {}),
    ...(errors.length ? { errors } : {}),
  };
}

/**
 * One DM to each counted teammate who gave no kudos this week and hasn't had this week's DM,
 * REMINDER_DM_POOL at a time. Each is claimed first (the insert is the claim) and given back if
 * Slack refuses it. Returns how many were sent.
 */
async function sendDms(deps: Deps, week: WeekWindow, people: Person[], givers: ReadonlySet<string>, errors: string[]): Promise<number> {
  let sentBefore: Set<string>;
  try {
    sentBefore = new Set(await deps.store.listReminderDms(week.key));
  } catch (error) {
    errors.push(`dm list: ${error instanceof Error ? error.name : typeof error}`);
    return 0;
  }
  const todo = people.filter((p) => isCountedPerson(p) && p.slackUserId && !givers.has(p.id) && !sentBefore.has(p.id));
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
        await deps.slack.postMessage({ channel: p.slackUserId!, ...kudosReminderDm() });
        sent += 1;
      } catch (error) {
        errors.push(`dm ${p.id}: ${error instanceof Error ? error.name : typeof error}`);
        await deps.store.releaseReminderDm(week.key, p.id).catch(() => undefined);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(REMINDER_DM_POOL, todo.length) }, worker));
  return sent;
}
