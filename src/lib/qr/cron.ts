/**
 * The daily QR run (/api/cron/qr-recognition): deletes rate limit counters older than 2 days
 * (kudos_qr_prune_rate_events()); DMs the moderators about any waiting note nobody was told about
 * (its form's reply was sent before Slack answered, or Slack refused every DM), like the challenges
 * run does for claims; and posts approved visitor notes whose channel post didn't go out (Slack
 * down, no channel yet, or the work after the response cut off), the card only, for a week. Once per local day (its own run marker, `settings.last_qr_date`,
 * given back if the run fails). Errors are collected with ids only.
 */
import type { KudosStore } from "@/lib/data/store";
import type { SlackClient } from "@/lib/slack/client";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { notifyQrModerators, refreshQrMessages, shareVisitorNote } from "./moderation";

/** A waiting note this old with no moderator DM saved is DMed by the daily run (younger ones may still be going out). */
export const UNTOLD_NOTE_MINUTES = 10;
/** At most this many untold notes are DMed in one run (the rest the next day). */
export const UNTOLD_PER_RUN = 50;
/** An approved visitor note with no channel post is posted by the daily run for this long after its approval. */
export const REPOST_DAYS = 7;
/** At most this many reposts in one run, oldest approval first (the rest the next day, still inside the week). */
export const REPOSTS_PER_RUN = 20;

export interface QrRunResult {
  status: "ran" | "skipped";
  detail: string;
  pruned: number;
  /** Waiting notes whose moderators were DMed by this run (nobody had been told). */
  moderatorsTold: number;
  /** Approved visitor notes this run posted in the kudos channel (their first post failed). */
  reposted: number;
  errors: string[];
}

export async function runQrRecognition(deps: { store: KudosStore; slack: SlackClient | null }, options: { now: Date; timeZone: string; force?: boolean }): Promise<QrRunResult> {
  const key = toIsoDate(zonedDate(options.now, options.timeZone));
  const result: QrRunResult = { status: "ran", detail: "", pruned: 0, moderatorsTold: 0, reposted: 0, errors: [] };
  const settings = await deps.store.getSettings();
  if (!options.force) {
    if (settings.lastQrDate === key || !(await deps.store.claimRunMarker("lastQrDate", key))) {
      return { ...result, status: "skipped", detail: `QR codes for ${key} were already checked.` };
    }
  }
  try {
    result.pruned = await deps.store.pruneQrRateEvents();
    const slack = deps.slack;
    if (slack) {
      const settled = new Date(options.now.getTime() - UNTOLD_NOTE_MINUTES * 60_000);
      // Every waiting note (all pages), so notes already told about never hide newer untold ones.
      const waiting = await deps.store.listQrRecognitions({ statuses: ["pending"], createdBefore: settled, oldestFirst: true });
      const told = await deps.store.qrRecognitionsWithMessages(waiting.map((r) => r.id));
      for (const r of waiting.filter((x) => !told.has(x.id)).slice(0, UNTOLD_PER_RUN)) {
        const sent = await notifyQrModerators({ store: deps.store, slack }, r);
        if (sent.sent > 0) result.moderatorsTold += 1;
        result.errors.push(...sent.errors.map((e) => `note ${r.id}: ${e}`));
      }
      if (settings.kudosChannelId) {
        // By when it was approved (a note may have waited long before that), oldest first, capped.
        const since = new Date(options.now.getTime() - REPOST_DAYS * 86_400_000);
        const approved = await deps.store.listQrRecognitions({ statuses: ["approved"], moderatedAfter: since, moderatedBefore: settled });
        const unposted = approved
          .filter((r) => r.mode === "external" && !r.slackMessageTs)
          .sort((a, b) => a.moderatedAt!.getTime() - b.moderatedAt!.getTime())
          .slice(0, REPOSTS_PER_RUN);
        for (const r of unposted) {
          const errors = await shareVisitorNote({ store: deps.store, slack }, r, { dms: false });
          if ((await deps.store.getQrRecognition(r.id))?.slackMessageTs) {
            result.reposted += 1;
            errors.push(...(await refreshQrMessages({ store: deps.store, slack }, r.id)).errors);
          }
          result.errors.push(...errors.map((e) => `post ${r.id}: ${e}`));
        }
      }
    }
  } catch (error) {
    if (!options.force) await deps.store.releaseRunMarker("lastQrDate", key, settings.lastQrDate);
    throw error;
  }
  result.detail = `Removed ${result.pruned} old rate limit ${result.pruned === 1 ? "event" : "events"}.`;
  return result;
}
