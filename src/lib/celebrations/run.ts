import type { KudosStore } from "@/lib/data/store";
import type { JobResult } from "@/lib/recap/run";
import type { SlackClient } from "@/lib/slack/client";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { celebrationsCard } from "./card";
import { celebrationsOn } from "./match";

/**
 * Posts today's birthdays and work anniversaries (today in the configured timezone). Posts
 * nothing on a day with no celebrations. Cron runs post at most once per day; `force` (admin
 * test mode) skips the enabled/already-posted checks.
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
  if (settings.lastCelebrationsDate === key && !options.force) {
    return { status: "skipped", detail: `Celebrations for ${key} were already posted.` };
  }

  const [dates, people] = await Promise.all([deps.store.listCelebrations(), deps.store.listPeople()]);
  const active = new Map(people.filter((p) => p.isActive && !p.isBot).map((p) => [p.id, p]));
  const card = celebrationsCard(celebrationsOn(today, dates), active);
  if (!card) return { status: "skipped", detail: `Nothing to celebrate on ${key}.` };

  const posted = await deps.slack.postMessage({ channel, ...card });
  if (!options.force) await deps.store.updateSettings({ lastCelebrationsDate: key });
  return { status: "posted", detail: `Posted celebrations for ${key}.`, channel: posted.channel, ts: posted.ts, message: card };
}
