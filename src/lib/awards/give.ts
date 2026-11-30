/**
 * Giving a spot award, the parts Slack and the site share: which awards someone may give now (with
 * what's left this period), and what happens after a grant is saved (the card in the kudos channel
 * and the recipient's DM). The grant itself is kudos_give_award() (service role), which checks
 * everything again under a lock on the award row.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Award, AwardGrant, Person } from "@/lib/domain/types";
import { isKudosAdminPerson } from "@/lib/kudos/give";
import { awardCard, awardDm } from "@/lib/slack/award-messages";
import type { SlackClient } from "@/lib/slack/client";
import { awardWindow, budgetLeft, givableAwards, isCountedPerson, usedInWindow, type AwardWindow } from "./rules";

export interface GiverAward {
  award: Award;
  window: AwardWindow;
  used: number;
  /** null = no limit. */
  left: number | null;
}

/**
 * The active awards this person may give (delegated, or every one for an admin, super admin or
 * owner), each with this period's budget. Empty for anyone who isn't a counted teammate.
 */
export async function giverAwards(store: KudosStore, person: Person, now: Date, timeZone: string): Promise<{ isAdmin: boolean; awards: GiverAward[] }> {
  if (!isCountedPerson(person)) return { isAdmin: false, awards: [] };
  const [isAdmin, all] = await Promise.all([isKudosAdminPerson(store, person), store.listAwards()]);
  const mine = givableAwards(all, person.id, isAdmin);
  if (mine.length === 0) return { isAdmin, awards: [] };
  const windows = new Map(mine.map((a) => [a.id, awardWindow(now, timeZone, a.period, a.budgetResetAt)]));
  const limited = mine.filter((a) => a.budgetCount !== null);
  // Only what counts now (grants since the earliest window start; a manual budget never reset reads all).
  const starts = limited.map((a) => windows.get(a.id)!.start);
  const from = starts.includes(null) ? undefined : starts.reduce<Date | undefined>((m, s) => (!m || s! < m ? s! : m), undefined);
  const grants = limited.length ? await store.listAwardGrants({ awardIds: limited.map((a) => a.id), ...(from ? { from } : {}) }) : [];
  return {
    isAdmin,
    awards: mine.map((award) => {
      const window = windows.get(award.id)!;
      const used = award.budgetCount === null ? 0 : usedInWindow(grants.filter((g) => g.awardId === award.id), window);
      return { award, window, used, left: budgetLeft(award, used) };
    }),
  };
}

export interface AnnounceAwardResult {
  cardTs: string | null;
  dmSent: boolean;
  errors: string[];
}

/**
 * After a new grant (never a repeat): the card in the kudos channel (no points on it, like kudos)
 * and the recipient's DM (the points line only while points are on). Slack failures are collected,
 * never thrown: the award is saved either way.
 */
export async function announceAward(deps: { store: KudosStore; slack: SlackClient }, grant: AwardGrant): Promise<AnnounceAwardResult> {
  const result: AnnounceAwardResult = { cardTs: null, dmSent: false, errors: [] };
  const [settings, award, giver, recipient] = await Promise.all([
    deps.store.getSettings(),
    deps.store.getAward(grant.awardId),
    deps.store.getPerson(grant.giverId),
    deps.store.getPerson(grant.recipientId),
  ]);
  if (!award || !giver || !recipient) return { ...result, errors: ["award, giver or recipient not found"] };
  let permalink: string | null = null;
  if (settings.kudosChannelId) {
    try {
      const posted = await deps.slack.postMessage({ channel: settings.kudosChannelId, ...awardCard({ award, giver, recipient, message: grant.message }) });
      result.cardTs = posted.ts;
      await deps.store.setAwardGrantMessage(grant.id, posted.channel, posted.ts);
      permalink = await deps.slack.getPermalink(posted.channel, posted.ts);
    } catch (error) {
      result.errors.push(`card: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else {
    result.errors.push("no kudos channel set");
  }
  if (recipient.slackUserId) {
    try {
      const points = settings.pointsEnabled ? grant.points : 0;
      await deps.slack.postMessage({ channel: recipient.slackUserId, ...awardDm({ award, giver, message: grant.message, points, cardPermalink: permalink }) });
      result.dmSent = true;
    } catch (error) {
      result.errors.push(`dm ${recipient.slackUserId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}
