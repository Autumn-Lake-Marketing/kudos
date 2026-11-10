import type { KudosStore } from "@/lib/data/store";
import type { Block, SlackClient } from "@/lib/slack/client";
import { weeklyRecapCard } from "./card";
import { buildWeeklyRecap } from "./recap";
import { previousWeek } from "./week";

export type JobResult =
  | { status: "posted"; detail: string; channel: string; ts: string; message: { text: string; blocks: Block[] } }
  | { status: "skipped"; detail: string };

/**
 * Posts the recap for the last completed week. Cron runs are idempotent (a week is only posted
 * once); `force` (admin test mode) skips the enabled/already-posted checks.
 */
export async function runWeeklyRecap(
  deps: { store: KudosStore; slack: SlackClient },
  options: { now: Date; timeZone: string; force?: boolean },
): Promise<JobResult> {
  const settings = await deps.store.getSettings();
  if (!settings.weeklyRecapEnabled && !options.force) return { status: "skipped", detail: "Weekly recap is turned off in settings." };
  if (!settings.kudosChannelId) return { status: "skipped", detail: "No kudos channel is configured." };

  const week = previousWeek(options.now, options.timeZone);
  if (settings.lastRecapWeekStart === week.key && !options.force) {
    return { status: "skipped", detail: `The recap for the week of ${week.key} was already posted.` };
  }

  const [kudos, values, people, gives] = await Promise.all([
    deps.store.listKudos({ from: week.start, to: week.end }),
    deps.store.listValues({ includeInactive: true }),
    deps.store.listPeople(),
    // Points off: the recap is exactly the Phase 1 one.
    settings.pointsEnabled ? deps.store.listLedger({ kinds: ["give"], from: week.start, to: week.end }) : Promise.resolve(null),
  ]);
  const recap = buildWeeklyRecap(kudos, week, values, gives);
  const card = weeklyRecapCard(recap, week, new Map(people.map((p) => [p.id, p])), values);
  const posted = await deps.slack.postMessage({ channel: settings.kudosChannelId, ...card });
  if (!options.force) await deps.store.updateSettings({ lastRecapWeekStart: week.key });

  return {
    status: "posted",
    detail: `Posted the recap for the week of ${week.key} (${recap.totalKudos} kudos).`,
    channel: posted.channel,
    ts: posted.ts,
    message: card,
  };
}
