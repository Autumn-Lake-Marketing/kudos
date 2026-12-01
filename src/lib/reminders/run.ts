import { isCountedPerson } from "@/lib/awards/rules";
import { upcomingCelebrations } from "@/lib/celebrations/upcoming";
import type { KudosStore } from "@/lib/data/store";
import type { JobResult } from "@/lib/recap/run";
import type { Block, SlackClient } from "@/lib/slack/client";
import { zonedDate } from "@/lib/time/zoned";
import { kudosReminderCard, kudosReminderDm } from "./card";
import { isReminderDay, reminderWeek, WEEKDAY_NAMES } from "./schedule";

/** The reminder's upcoming window (today and the next six days). */
export const REMINDER_UPCOMING_DAYS = 7;
export type ReminderResult = JobResult & { dms?: number; errors?: string[] };

/**
 * The weekly recognition reminder. The cron runs daily and posts only when today (in
 * KUDOS_TIMEZONE) is settings.kudosReminderWeekday, at most once per local week: the week's start
 * date is claimed first (`last_kudos_reminder_week_start`, a conditional update) and given back if
 * posting fails, so a retry the same day posts and a weekday changed mid-week never sends a second
 * one. After the post, with kudosReminderDmEnabled, one DM to each counted teammate who gave no
 * kudos since the week started (one per person per week: only the run holding the week's claim
 * sends them, after its post). If the opt-outs can't be read, nothing is posted and the week is
 * given back (an opt-out is never ignored).
 *
 * `force` ("Send reminder now", test mode) posts whatever the day, never touches the marker and
 * sends no DMs.
 */
export async function runKudosReminder(deps: { store: KudosStore; slack: SlackClient }, options: { now: Date; timeZone: string; force?: boolean }): Promise<ReminderResult> {
  const settings = await deps.store.getSettings();
  if (!settings.kudosReminderEnabled && !options.force) return { status: "skipped", detail: "The weekly reminder is turned off in settings." };
  const channel = settings.kudosReminderChannelId ?? settings.kudosChannelId;
  if (!channel) return { status: "skipped", detail: "No reminder or kudos channel is configured." };
  const weekday = settings.kudosReminderWeekday;
  if (!options.force && !isReminderDay(options.now, options.timeZone, weekday)) {
    return { status: "skipped", detail: `The reminder goes out on ${WEEKDAY_NAMES[weekday] ?? "its day"}s.` };
  }

  const week = reminderWeek(options.now, options.timeZone);
  const already = { status: "skipped", detail: `The reminder for the week of ${week.key} was already sent.` } as const;
  if (settings.lastKudosReminderWeekStart === week.key && !options.force) return already;
  if (!options.force && !(await deps.store.claimRunMarker("lastKudosReminderWeekStart", week.key))) return already;
  const release = () => (options.force ? Promise.resolve() : deps.store.releaseRunMarker("lastKudosReminderWeekStart", week.key, settings.lastKudosReminderWeekStart));

  let card: { text: string; blocks: Block[] };
  let posted: { channel: string; ts: string };
  let people: Awaited<ReturnType<KudosStore["listPeople"]>>;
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
  if (settings.kudosReminderDmEnabled && !options.force) {
    const quiet = people.filter((p) => isCountedPerson(p) && p.slackUserId && !givers.has(p.id));
    for (const p of quiet) {
      try {
        await deps.slack.postMessage({ channel: p.slackUserId!, ...kudosReminderDm() });
        dms += 1;
      } catch (error) {
        errors.push(`dm ${p.id}: ${error instanceof Error ? error.name : typeof error}`);
      }
    }
  }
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
