import type { KudosStore } from "@/lib/data/store";
import type { JobResult } from "@/lib/recap/run";
import type { SlackClient } from "@/lib/slack/client";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { celebrationsCard } from "./card";
import { celebrationsOn } from "./match";

/**
 * Posts today's birthdays and work anniversaries (today in the configured timezone). Posts
 * nothing on a day with no celebrations. Cron runs post at most once per day: the day is claimed
 * first (a conditional update), and given back if there's nothing to post or posting fails.
 * `force` (admin test mode) skips the enabled/already-posted checks and never touches the marker.
 */
export async function runDailyCelebrations(
  deps: { store: KudosStore; slack: SlackClient },
  options: { now: Date; timeZone: string; force?: boolean },
): Promise<JobResult> {
  const settings = await deps.store.getSettings();
  if (!settings.celebrationsEnabled && !options.force) return { status: "skipped", detail: "Celebrations are turned off in settings." };
  const channel = settings.celebrationsChannelId ?? settings.kudosChannelId;
  if (!channel) return { status: "skipped", detail: "No celebrations or kudos channel is configured." };

  const today = zonedDate(options.now, options.timeZone);
  const key = toIsoDate(today);
  const already = { status: "skipped", detail: `Celebrations for ${key} were already posted.` } as const;
  if (settings.lastCelebrationsDate === key && !options.force) return already;
  if (!options.force && !(await deps.store.claimRunMarker("lastCelebrationsDate", key))) return already;
  const release = () => (options.force ? Promise.resolve() : deps.store.releaseRunMarker("lastCelebrationsDate", key, settings.lastCelebrationsDate));

  let card: ReturnType<typeof celebrationsCard>;
  let posted: { channel: string; ts: string };
  try {
    const [dates, people] = await Promise.all([deps.store.listCelebrations(), deps.store.listPeople()]);
    const active = new Map(people.filter((p) => p.isActive && !p.isBot).map((p) => [p.id, p]));
    card = celebrationsCard(celebrationsOn(today, dates), active);
    if (!card) {
      // Nothing to post today: give the day back (as before, a later run may still post).
      await release();
      return { status: "skipped", detail: `Nothing to celebrate on ${key}.` };
    }
    posted = await deps.slack.postMessage({ channel, ...card });
  } catch (error) {
    await release();
    throw error;
  }
  return { status: "posted", detail: `Posted celebrations for ${key}.`, channel: posted.channel, ts: posted.ts, message: card };
}
