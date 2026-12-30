import type { KudosStore } from "@/lib/data/store";
import type { Settings } from "@/lib/domain/types";
import type { Block, SlackClient } from "@/lib/slack/client";
import { weeklyRecapCard } from "./card";
import { buildWeeklyRecap } from "./recap";
import { previousWeek } from "./week";
import { announcementGif, postWithGif } from "@/lib/gifs/announce";

export type JobResult =
  | { status: "posted"; detail: string; channel: string; ts: string; message: { text: string; blocks: Block[] } }
  | { status: "skipped"; detail: string };

/**
 * Posts the recap for the last completed week. Cron runs are idempotent (a week is only posted
 * once): the week is claimed first (a conditional update, so of two overlapping runs only one
 * posts), and the claim is given back only if posting fails. `force` (admin test mode) skips the
 * enabled/already-posted checks and never touches the marker.
 */
export async function runWeeklyRecap(
  deps: { store: KudosStore; slack: SlackClient },
  options: { now: Date; timeZone: string; force?: boolean },
): Promise<JobResult> {
  const settings = await deps.store.getSettings();
  if (!settings.weeklyRecapEnabled && !options.force) return { status: "skipped", detail: "Weekly recap is turned off in settings." };
  if (!settings.kudosChannelId) return { status: "skipped", detail: "No kudos channel is configured." };
  const configured = { ...settings, kudosChannelId: settings.kudosChannelId };

  const week = previousWeek(options.now, options.timeZone);
  const already = { status: "skipped", detail: `The recap for the week of ${week.key} was already posted.` } as const;
  if (settings.lastRecapWeekStart === week.key && !options.force) return already;
  if (!options.force && !(await deps.store.claimRunMarker("lastRecapWeekStart", week.key))) return already;
  const release = () => (options.force ? Promise.resolve() : deps.store.releaseRunMarker("lastRecapWeekStart", week.key, settings.lastRecapWeekStart));

  let posted: { channel: string; ts: string };
  let card: { text: string; blocks: Block[] };
  let total: number;
  try {
    ({ posted, card, total } = await postRecap(deps, configured, week));
  } catch (error) {
    await release();
    throw error;
  }

  return {
    status: "posted",
    detail: `Posted the recap for the week of ${week.key} (${total} kudos).`,
    channel: posted.channel,
    ts: posted.ts,
    message: card,
  };
}

async function postRecap(
  deps: { store: KudosStore; slack: SlackClient },
  settings: Settings & { kudosChannelId: string },
  week: ReturnType<typeof previousWeek>,
) {
  const [kudos, people, gives] = await Promise.all([
    deps.store.listKudos({ from: week.start, to: week.end }),
    deps.store.listPeople(),
    // Points off: the recap is exactly the Phase 1 one.
    settings.pointsEnabled ? deps.store.listLedger({ kinds: ["give"], from: week.start, to: week.end }) : Promise.resolve(null),
  ]);
  const recap = buildWeeklyRecap(kudos, week, gives);
  const card = weeklyRecapCard(recap, week, new Map(people.map((p) => [p.id, p])));
  // One of the admins' GIFs for Kudos's own posts, when that's on (Settings → GIFs); never a reason not to post.
  const posted = await postWithGif(deps.slack, { channel: settings.kudosChannelId, ...card }, await announcementGif(deps.store, "recap"));
  return { posted, card, total: recap.totalKudos };
}
