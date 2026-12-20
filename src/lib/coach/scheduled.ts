/**
 * The coach-scheduled cron's run (every 5 minutes, /api/cron/coach-scheduled): posts the Coach
 * announcements admins scheduled, once each, when their time has come.
 *
 * Each due draft is claimed by kudos_coach_claim_scheduled() (one at a time, FOR UPDATE SKIP LOCKED,
 * one posting attempt per claim, the same 5-minute lease as Post now), which also ends its schedule.
 * So two overlapping runs, or a run and an admin's Post now, never post the same draft twice: the
 * loser finds it claimed (or no longer scheduled) and leaves it. Then it's posted by
 * postClaimedAnnouncement(), the code Post now uses. What happens after:
 * - posted: approved, with its Slack message; decided_by is the admin who scheduled it;
 * - nothing posted (Slack refused, no kudos channel, Slack not connected, the text too long, a
 *   failure before Slack was called): the draft waits again as a plain draft with
 *   "Scheduled post failed: …" on it, for an admin to post now, schedule again or decline;
 * - Slack didn't confirm: held, like Post now; nothing is posted again until an admin checks the
 *   channel. A held or claimed draft is never picked by a run;
 * - found more than SCHEDULED_POST_MAX_LATE_MINUTES late (the cron didn't run in time): not posted;
 *   it waits again with "Scheduled post failed: …", so nothing goes out hours late by itself.
 * At most SCHEDULED_POSTS_PER_RUN a run, and nothing new is claimed after SCHEDULED_RUN_BUDGET_MS:
 * the rest go next run. Logs carry draft ids and outcomes only.
 */
import type { KudosStore } from "@/lib/data/store";
import type { SlackClient } from "@/lib/slack/client";
import { postClaimedAnnouncement, type PostOutcome } from "./approve";
import { SCHEDULED_POST_MAX_LATE_MINUTES, SCHEDULED_POSTS_PER_RUN, SCHEDULED_RUN_BUDGET_MS } from "./limits";

export interface ScheduledRunResult {
  /** Draft ids posted this run. */
  posted: string[];
  /** Draft ids that waited again with an error (nothing posted). */
  failed: string[];
  /** Draft ids held until an admin checks the channel. */
  held: string[];
  /** A run that stopped at its limit or its time budget (the rest go next run). */
  more: boolean;
}

export async function runScheduledAnnouncements(
  deps: { store: KudosStore; slack: SlackClient | null },
  options: { limit?: number; budgetMs?: number; clock?: () => number; now?: () => Date } = {},
): Promise<ScheduledRunResult> {
  const limit = Math.max(1, Math.min(20, options.limit ?? SCHEDULED_POSTS_PER_RUN));
  const budget = options.budgetMs ?? SCHEDULED_RUN_BUDGET_MS;
  const clock = options.clock ?? (() => Date.now());
  const now = options.now ?? (() => new Date());
  const started = clock();
  const result: ScheduledRunResult = { posted: [], failed: [], held: [], more: false };
  const settings = await deps.store.getSettings();
  const add = (id: string, outcome: PostOutcome) => (outcome === "posted" ? result.posted : outcome === "held" ? result.held : result.failed).push(id);

  for (let i = 0; ; i++) {
    if (i >= limit || clock() - started > budget) {
      result.more = true;
      break;
    }
    const [claim] = await deps.store.claimScheduledCoachPosts(1);
    if (!claim) break;
    const giveBack = async (error: string) => {
      // Nothing was posted: the draft waits again with the error (its schedule ended with the claim).
      for (let tries = 0; tries < 2; tries++) {
        if (await deps.store.releaseCoachPost({ id: claim.id, attempt: claim.attempt, error, uncertain: false }).catch(() => false)) break;
      }
      add(claim.id, "not_posted");
    };
    if (now().getTime() - claim.scheduledFor.getTime() > SCHEDULED_POST_MAX_LATE_MINUTES * 60_000) {
      await giveBack(`Scheduled post failed: it was more than ${SCHEDULED_POST_MAX_LATE_MINUTES / 60} hours late (the scheduled run didn't happen in time), so nothing was posted.`);
      continue;
    }
    if (!settings.kudosChannelId) {
      await giveBack("Scheduled post failed: no kudos channel is picked in Settings. Nothing was posted.");
      continue;
    }
    if (!deps.slack) {
      await giveBack("Scheduled post failed: Slack isn't connected (no bot token). Nothing was posted.");
      continue;
    }
    try {
      const r = await postClaimedAnnouncement({ store: deps.store, slack: deps.slack }, { id: claim.id, attempt: claim.attempt, channel: settings.kudosChannelId, origin: "schedule" });
      add(claim.id, r.outcome);
    } catch (error) {
      // Unexpected: the claim stays and runs out, and a claim left past its lease is held (never posted again by itself).
      console.error("scheduled coach post failed", claim.id, error instanceof Error ? error.name : typeof error);
      result.held.push(claim.id);
    }
  }
  return result;
}
