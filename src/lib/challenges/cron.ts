/**
 * The daily challenges run (/api/cron/challenges): ends every live challenge whose end date has
 * passed (kudos_end_due_challenges(), on the database clock) and redraws its announcement without
 * the "Submit a claim" button; posts any announcement that didn't go out when its challenge went
 * live (Slack was down); DMs the reviewers about any waiting claim nobody was told about (its save's
 * reply was lost, or Slack refused every DM), like a survey invite whose DM is retried. Award budgets need nothing: they're computed from periods, never stored.
 * Once per local day (its own run marker, `settings.last_challenges_date`, given back if the run
 * fails). Errors are collected with ids only.
 */
import type { KudosStore } from "@/lib/data/store";
import type { SlackClient } from "@/lib/slack/client";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import { announceChallenge, refreshChallengeAnnouncement } from "./announce";
import { notifyReviewers } from "./claims";

/** How long after a challenge ends (or is archived) the daily run keeps redrawing its post. */
export const REDRAW_DAYS = 7;
/** A waiting claim this old with no reviewer DM saved is DMed by the daily run (younger ones may still be going out). */
export const UNTOLD_CLAIM_MINUTES = 10;

export interface ChallengesRunResult {
  status: "ran" | "skipped";
  detail: string;
  ended: string[];
  announced: number;
  /** Waiting claims whose reviewers were DMed by this run (nobody had been told). */
  reviewersTold: number;
  errors: string[];
}

export async function runChallenges(
  deps: { store: KudosStore; slack: SlackClient | null },
  options: { now: Date; timeZone: string; force?: boolean },
): Promise<ChallengesRunResult> {
  const key = toIsoDate(zonedDate(options.now, options.timeZone));
  const result: ChallengesRunResult = { status: "ran", detail: "", ended: [], announced: 0, reviewersTold: 0, errors: [] };
  const settings = await deps.store.getSettings();
  if (!options.force) {
    if (settings.lastChallengesDate === key || !(await deps.store.claimRunMarker("lastChallengesDate", key))) {
      return { ...result, status: "skipped", detail: `Challenges for ${key} were already checked.` };
    }
  }
  try {
    result.ended = await deps.store.endDueChallenges();
    const slack = deps.slack;
    if (slack) {
      // Every post of a challenge that ended or was archived in the last week is redrawn without its
      // button: today's, and any earlier redraw that failed (Slack down, or an admin's End / Archive
      // whose redraw didn't go through). Redrawing one that's already right changes nothing.
      const since = new Date(options.now.getTime() - REDRAW_DAYS * 86_400_000);
      const closed = (await deps.store.listChallenges({ statuses: ["ended", "archived"] })).filter(
        (c) => c.slackMessageTs && (result.ended.includes(c.id) || (c.endedAt ?? c.archivedAt ?? new Date(0)) >= since || (c.archivedAt ?? new Date(0)) >= since),
      );
      for (const c of closed) {
        const done = await refreshChallengeAnnouncement({ store: deps.store, slack }, c.id);
        if (done.error) result.errors.push(`announcement ${c.id}: ${done.error}`);
      }
      // Live, announcing, never posted (the post at go-live failed): try once a day.
      const missing = (await deps.store.listChallenges({ statuses: ["live"] })).filter((c) => c.announce && !c.slackMessageTs);
      for (const c of missing) {
        const done = await announceChallenge({ store: deps.store, slack }, c.id);
        if (done.posted) result.announced += 1;
        else if (done.error) result.errors.push(`announce ${c.id}: ${done.error}`);
      }
      const settled = new Date(options.now.getTime() - UNTOLD_CLAIM_MINUTES * 60_000);
      for (const claim of await deps.store.listChallengeClaims({ statuses: ["submitted"] })) {
        if (claim.createdAt > settled || (await deps.store.listClaimAdminMessages(claim.id)).length > 0) continue;
        const told = await notifyReviewers({ store: deps.store, slack }, claim);
        if (told.sent > 0) result.reviewersTold += 1;
        result.errors.push(...told.errors.map((e) => `claim ${claim.id}: ${e}`));
      }
    }
  } catch (error) {
    if (!options.force) await deps.store.releaseRunMarker("lastChallengesDate", key, settings.lastChallengesDate);
    throw error;
  }
  result.detail = `Ended ${result.ended.length} ${result.ended.length === 1 ? "challenge" : "challenges"}.`;
  return result;
}
