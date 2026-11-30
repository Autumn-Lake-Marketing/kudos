/**
 * Claims, the parts Slack and the site share: what a member can claim now; after a new claim, the
 * reviewers' DMs (every one remembered, so all are redrawn after a review); a review (from a
 * Slack button, the Reject modal or the site) through kudos_review_challenge_claim(), which locks
 * the claim (a second click gets acted = false and who reviewed it); then the claimant's DM, the
 * optional "X completed <challenge>" post, and the redraw. Who may review is checked before any
 * write: an owner, or a counted admin / super admin with an email, never the claimant (the
 * database checks the role and the claimant again). Slack failures are collected, never thrown.
 */
import type { KudosStore } from "@/lib/data/store";
import type { Challenge, ChallengeClaim, Person } from "@/lib/domain/types";
import { groupIdsOf } from "@/lib/groups/form";
import { listRedemptionAdmins } from "@/lib/redemptions/notify";
import { adminClaimMessage, claimResultDm } from "@/lib/slack/claim-messages";
import { completionPost } from "@/lib/slack/challenge-messages";
import type { SlackClient } from "@/lib/slack/client";
import { alreadyReviewedText, challengeWindow, claimRefusal, inAudience, type ClaimRefusal } from "./rules";

export interface ClaimDeps {
  store: KudosStore;
  /** Null when Slack isn't set up (nothing is sent; the change still happens). */
  slack: SlackClient | null;
}

export interface MemberChallenge {
  challenge: Challenge;
  /** Their own claims on it, newest first. */
  claims: ChallengeClaim[];
  /** Why they can't claim it now (null = they can). */
  refusal: ClaimRefusal | null;
}

/**
 * The live and ended challenges this person is in the audience of, and any they claimed (archived
 * ones too, so their claims and the result DM's link stay), with their claims and whether they can
 * claim now. Works with a member's session (RLS shows just these) and with the service role
 * (Slack), where the audience is checked here.
 */
export async function memberChallenges(store: KudosStore, personId: string, now: Date): Promise<MemberChallenge[]> {
  const [challenges, groups, claims] = await Promise.all([store.listChallenges({ statuses: ["live", "ended", "archived"] }), store.listGroups(), store.listChallengeClaims({ personId })]);
  const mine = groupIdsOf(groups, personId);
  return challenges
    .map((challenge) => {
      const own = claims.filter((x) => x.challengeId === challenge.id);
      return { challenge, claims: own, refusal: claimRefusal(challenge, { now, personGroupIds: mine, claims: own }) };
    })
    .filter((m) => m.claims.length > 0 || (m.challenge.status !== "archived" && inAudience(m.challenge, mine)));
}

/** The ones to show as "open to you" (live, started, not ended, in the audience, under the limit). */
export function claimable(list: readonly MemberChallenge[]): MemberChallenge[] {
  return list.filter((m) => m.refusal === null);
}

/** Started-later ones, for "coming up". */
export function upcoming(list: readonly MemberChallenge[], now: Date): MemberChallenge[] {
  return list.filter((m) => challengeWindow(m.challenge, now) === "upcoming");
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Reviewers who get the DMs: owners and counted admins / super admins in Slack, never the claimant. */
export async function claimReviewers(store: KudosStore, claimantId: string): Promise<Person[]> {
  return (await listRedemptionAdmins(store)).filter((p) => p.id !== claimantId);
}

async function contextFor(store: KudosStore, claim: ChallengeClaim) {
  const [challenge, claimant, settings, reviewer] = await Promise.all([
    store.getChallenge(claim.challengeId),
    store.getPerson(claim.personId),
    store.getSettings(),
    claim.reviewedByPersonId ? store.getPerson(claim.reviewedByPersonId) : Promise.resolve(null),
  ]);
  return { challenge, claimant, settings, reviewer };
}

/** After a new claim: a DM to each reviewer, each remembered for the redraw. */
export async function notifyReviewers(deps: { store: KudosStore; slack: SlackClient }, claim: ChallengeClaim): Promise<{ sent: number; errors: string[] }> {
  const result = { sent: 0, errors: [] as string[] };
  const { challenge, claimant, settings } = await contextFor(deps.store, claim);
  if (!challenge) return { ...result, errors: ["challenge not found"] };
  const reviewers = await claimReviewers(deps.store, claim.personId);
  if (reviewers.length === 0) result.errors.push("no admin is linked to Slack");
  const message = adminClaimMessage(claim, { challenge, claimant, pointsEnabled: settings.pointsEnabled });
  for (const r of reviewers) {
    try {
      const posted = await deps.slack.postMessage({ channel: r.slackUserId!, ...message });
      result.sent += 1;
      try {
        await deps.store.saveClaimAdminMessage({ claimId: claim.id, channel: posted.channel, ts: posted.ts });
      } catch (error) {
        result.errors.push(`remember ${r.slackUserId}: ${errorText(error)}`);
      }
    } catch (error) {
      result.errors.push(`dm ${r.slackUserId}: ${errorText(error)}`);
    }
  }
  // Reviewed (or withdrawn) while these went out: redraw them all as it is now.
  const now = await deps.store.getChallengeClaim(claim.id);
  if (now && now.status !== claim.status) result.errors.push(...(await refreshClaimMessages(deps, claim.id)).errors);
  return result;
}

/** Redraw every reviewer DM about a claim as it is now (buttons gone once it's reviewed). */
export async function refreshClaimMessages(deps: { store: KudosStore; slack: SlackClient }, claimId: string): Promise<{ sent: number; errors: string[] }> {
  const result = { sent: 0, errors: [] as string[] };
  const messages = await deps.store.listClaimAdminMessages(claimId);
  if (messages.length === 0) return result;
  for (const m of messages) {
    try {
      // Read right before each update and again after: a redraw never leaves an older state showing.
      let drawn = "";
      for (let attempt = 0; attempt < 5; attempt++) {
        const claim = await deps.store.getChallengeClaim(claimId);
        if (!claim) return { ...result, errors: ["claim not found"] };
        const { challenge, claimant, settings, reviewer } = await contextFor(deps.store, claim);
        if (!challenge) return { ...result, errors: ["challenge not found"] };
        const message = adminClaimMessage(claim, { challenge, claimant, reviewer, pointsEnabled: settings.pointsEnabled });
        const key = JSON.stringify(message.blocks);
        if (key === drawn) break;
        await deps.slack.updateMessage({ channel: m.channel, ts: m.ts, ...message });
        drawn = key;
      }
      result.sent += 1;
    } catch (error) {
      result.errors.push(`update ${m.channel}: ${errorText(error)}`);
    }
  }
  return result;
}

export type ReviewOutcome =
  /** Someone got there first (or it was withdrawn): nothing changed. */
  | { kind: "already"; claim: ChallengeClaim; reviewer: Person | null }
  | { kind: "done"; claim: ChallengeClaim };

/**
 * Approve or reject in the database, for a reviewer already identified (never the browser's word):
 * one review per claim (acted = false: someone got there first, or it was withdrawn). A rule
 * refusal is a PointsRuleError (its own words). Nothing is sent: see afterClaimReview().
 */
export async function decideClaim(store: KudosStore, input: { claimId: string; admin: Person; decision: "approve" | "reject"; note: string | null }): Promise<ReviewOutcome> {
  const actor = input.admin.email?.trim() || input.admin.displayName;
  const done = await store.reviewChallengeClaim({ claimId: input.claimId, adminPersonId: input.admin.id, decision: input.decision, note: input.note, actor });
  if (!done.acted) {
    const reviewer = done.claim.reviewedByPersonId ? await store.getPerson(done.claim.reviewedByPersonId) : null;
    return { kind: "already", claim: done.claim, reviewer };
  }
  return { kind: "done", claim: done.claim };
}

/**
 * The Slack side of a review: for a new decision the claimant's DM and (approved, when the
 * challenge posts them) "X completed <challenge>" in the kudos channel; either way every reviewer
 * DM is redrawn. Failures are logged (ids only), never thrown.
 */
export async function afterClaimReview(deps: { store: KudosStore; slack: SlackClient }, outcome: ReviewOutcome): Promise<void> {
  const errors: string[] = [];
  if (outcome.kind === "done") {
    const { challenge, claimant, settings } = await contextFor(deps.store, outcome.claim);
    if (challenge && claimant?.slackUserId) {
      try {
        await deps.slack.postMessage({ channel: claimant.slackUserId, ...claimResultDm(outcome.claim, { challenge, pointsEnabled: settings.pointsEnabled }) });
      } catch (error) {
        errors.push(`dm ${claimant.slackUserId}: ${errorText(error)}`);
      }
    }
    if (challenge && claimant && outcome.claim.status === "approved" && challenge.postCompletions && settings.kudosChannelId) {
      try {
        await deps.slack.postMessage({ channel: settings.kudosChannelId, ...completionPost({ challenge, person: claimant }) });
      } catch (error) {
        errors.push(`completion post: ${errorText(error)}`);
      }
    }
  }
  errors.push(...(await refreshClaimMessages(deps, outcome.claim.id)).errors);
  logErrors("claim review Slack errors", outcome.claim.id, errors);
}

/** decideClaim(), then (with Slack) afterClaimReview(). */
export async function reviewClaim(deps: ClaimDeps, input: { claimId: string; admin: Person; decision: "approve" | "reject"; note: string | null }): Promise<ReviewOutcome> {
  const outcome = await decideClaim(deps.store, input);
  if (deps.slack) await afterClaimReview({ store: deps.store, slack: deps.slack }, outcome);
  return outcome;
}

/** "Already approved by Dana Lee. Nothing changed." (site wording: names, no Slack markup). */
export function alreadyText(claim: ChallengeClaim, reviewer: Pick<Person, "displayName" | "realName"> | null): string {
  return alreadyReviewedText(claim, reviewer ? (reviewer.realName ?? reviewer.displayName) : claim.reviewedBy);
}

function logErrors(what: string, id: string, errors: string[]) {
  if (errors.length > 0) console.error(what, id, errors);
}
