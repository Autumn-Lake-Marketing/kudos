/**
 * An admin's decisions on Coach drafts (server-side; the actions call assertAdmin() first and pass
 * the service-role store). The only paths that carry out a draft:
 *
 * - an announcement is posted once to the kudos channel (text, and its GIF as an image block with
 *   alt text), claimed first so two clicks never post twice; the post's ts is saved with the
 *   approval. Each claim is one attempt's: it's confirmed right before Slack is called, and only it
 *   may finish or release the claim, so a late attempt never posts. If Slack refuses, nothing was
 *   posted and the draft keeps waiting with the error. If Slack didn't confirm (a timeout, a server
 *   error), or the post went out but its approval can't be confirmed, the draft is held
 *   (post_uncertain): a post is never taken down, and nothing is posted again until an admin checks
 *   the channel and says whether it's there (resolveUncertainPost());
 * - a giveaway, incentive or spot award proposal is only marked approved: no points, no award, no
 *   Slack post. The admin carries it out on the existing pages (carryOutLinks()).
 */
import type { KudosStore } from "@/lib/data/store";
import type { CoachDraft } from "@/lib/domain/types";
import { withAnnouncementGif } from "@/lib/gifs/announce";
import { isBlockRefusal, type SlackClient, type SlackMessage } from "@/lib/slack/client";
import { announcementMessage, announcementProblem, KIND_LABELS, slackDefinitelyRefused } from "./drafts";
import { gifAltText } from "./gif";

export type DecisionResult = { ok: boolean; message: string };

/** A post Slack didn't confirm is held: nothing is posted until an admin checks the channel. */
export const UNCERTAIN_TEXT = "Slack didn't confirm an earlier post of this draft. Check the kudos channel, then say whether it's there on this page. Nothing was posted.";

const POSTED_TEXT = "Approved and posted in the kudos channel.";

const alreadyText = (status: string, by: string | null) => `This draft was already ${status}${by ? ` by ${by}` : ""}. Nothing changed.`;

/** The Slack error's code only (never a message that could carry the payload). */
function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[a-z0-9_]{1,60}$/.test(code) ? code : error instanceof Error ? error.name : "unknown";
}

export async function approveAnnouncement(
  deps: { store: KudosStore; slack: SlackClient | null },
  input: { id: string; actor: string },
): Promise<DecisionResult> {
  const draft = await deps.store.getCoachDraft(input.id);
  if (!draft) return { ok: false, message: "That draft doesn't exist." };
  if (draft.kind !== "announcement") return { ok: false, message: "Only an announcement is posted." };
  if (draft.status !== "pending") return { ok: false, message: alreadyText(draft.status, draft.decidedBy) };
  if (draft.postUncertain) return { ok: false, message: UNCERTAIN_TEXT };
  const settings = await deps.store.getSettings();
  if (!settings.kudosChannelId) return { ok: false, message: "Pick the kudos channel in Settings first. Nothing was posted." };
  if (!deps.slack) return { ok: false, message: "Slack isn't connected (no bot token), so nothing was posted." };

  const claim = await deps.store.claimCoachPost(draft.id, input.actor);
  if (!claim.claimed || !claim.attempt) {
    if (claim.reason === "busy") return { ok: false, message: `${claim.decidedBy ?? "Another admin"} is posting it right now. Reload in a minute.` };
    if (claim.reason === "uncertain") return { ok: false, message: UNCERTAIN_TEXT };
    return { ok: false, message: alreadyText(claim.status, claim.decidedBy) };
  }
  const attempt = claim.attempt;
  // Giving this attempt's claim back (tried twice). If it can't be saved, the claim stays and runs
  // out; a claim left past its lease is held as "may be in the channel", so nothing posts twice.
  const release = async (error: string, uncertain: boolean) => {
    for (let i = 0; i < 2; i++) {
      if (await deps.store.releaseCoachPost({ id: draft.id, attempt, error, uncertain }).catch(() => false)) return true;
    }
    return false;
  };

  // Everything Slack needs is read before Slack is called: a failure here posted nothing.
  let message: SlackMessage;
  let current: CoachDraft;
  try {
    // What's posted is the draft as it is now (an edit can't land while the claim is held).
    current = (await deps.store.getCoachDraft(draft.id)) ?? draft;
    const [people, groups] = await Promise.all([
      current.audiencePersonIds.length > 0 ? deps.store.listPeople() : Promise.resolve([]),
      current.audienceGroupIds.length > 0 ? deps.store.listGroups() : Promise.resolve([]),
    ]);
    message = { channel: settings.kudosChannelId, ...announcementMessage(current, { people, groups }) };
  } catch (error) {
    console.error("coach announcement not prepared", error instanceof Error ? error.name : typeof error);
    await release("Couldn't prepare the post. Nothing was posted.", false);
    return { ok: false, message: "Couldn't prepare the post. Nothing was posted; try again." };
  }
  const tooLong = announcementProblem(current);
  if (tooLong) {
    await release(tooLong, false);
    return { ok: false, message: `${tooLong}. Nothing was posted.` };
  }
  // The last check before every send: this attempt still holds a live claim (renewed now). One that
  // ran out or was taken over never posts.
  const confirm = () => deps.store.confirmCoachPost({ id: draft.id, attempt }).catch(() => false);
  const tooLate = async () => {
    // Nothing was posted by this attempt: give its claim back if it's still ours (a no-op otherwise).
    await release("An approval took too long, so nothing was posted.", false);
    return { ok: false, message: "This took too long, so nothing was posted. Reload the page and check the draft." };
  };
  if (!(await confirm())) return tooLate();

  const slack = deps.slack;
  let posted: { channel: string; ts: string };
  try {
    if (!current.gifUrl) {
      posted = await slack.postMessage(message);
    } else {
      // The GIF as an image block with alt text. If Slack refuses it (nothing was posted), the text
      // alone, after checking the claim again (the refusal may have come late).
      try {
        posted = await slack.postMessage(withAnnouncementGif(message, { id: current.id, url: current.gifUrl, alt: gifAltText(current) }));
      } catch (error) {
        if (!isBlockRefusal(error)) throw error;
        console.warn("coach announcement GIF refused; posting without it", error.code);
        if (!(await confirm())) return tooLate();
        posted = await slack.postMessage(message);
      }
    }
  } catch (error) {
    const code = codeOf(error);
    if (slackDefinitelyRefused(error)) {
      const text = `Slack refused the post (${code}). Nothing was posted.`;
      await release(text, false);
      console.error("coach announcement refused", code);
      return { ok: false, message: `${text} The draft is still waiting.` };
    }
    // It may have gone out: hold the draft until an admin checks the channel (never a second post).
    const text = `Slack didn't confirm the post (${code}). It may be in the kudos channel.`;
    await release(text, true);
    console.error("coach announcement not confirmed", code);
    return { ok: false, message: `${text} Check the channel, then say whether it's there on this page.` };
  }

  // The post is out. From here on it's never taken down: whatever can't be confirmed is held for
  // an admin to settle ("it's in the channel").
  const finish = () => deps.store.finishCoachPost({ id: draft.id, attempt, channel: posted.channel, ts: posted.ts });
  const saved = await finish().catch((error: unknown) => {
    console.error("coach announcement approval not confirmed", error instanceof Error ? error.name : typeof error);
    return false;
  });
  if (saved) return { ok: true, message: POSTED_TEXT };
  const held = async (text: string) => {
    await release(text, true);
    return { ok: false, message: `${text} Reload this page, then say whether it's there.` };
  };
  let after: CoachDraft | null;
  try {
    after = await deps.store.getCoachDraft(draft.id);
  } catch {
    return held("The post went out but its approval couldn't be confirmed. It's in the kudos channel.");
  }
  if (after?.status === "approved") {
    if (after.resultTs === posted.ts && after.resultChannel === posted.channel) return { ok: true, message: POSTED_TEXT };
    // An admin found this post in the channel while its answer was slow: settled, nothing to do.
    if (after.resultTs === null) return { ok: true, message: "Approved: an admin already found this post in the kudos channel." };
    // Another attempt's post was saved: this one is a second copy.
    return { ok: false, message: "It was approved meanwhile with another post, and this one went out too. Delete the second copy in the kudos channel." };
  }
  if (after?.status === "declined") {
    return { ok: false, message: "It was declined meanwhile, but this post went out. Delete it in the kudos channel if it shouldn't stay." };
  }
  if (after?.postingAttempt === attempt) {
    // Still ours: the save didn't land. Try it once more before holding.
    if (await finish().catch(() => false)) return { ok: true, message: POSTED_TEXT };
  }
  return held("The post went out but its approval couldn't be saved. It's in the kudos channel.");
}

/**
 * After a post Slack didn't confirm, an admin checked the kudos channel. "posted": it's there, so
 * the draft is approved (no second post). "not_posted": it isn't, so it's posted now (claimed as
 * usual). Only one admin's answer counts.
 */
export async function resolveUncertainPost(
  deps: { store: KudosStore; slack: SlackClient | null },
  input: { id: string; actor: string; resolution: "posted" | "not_posted" },
): Promise<DecisionResult> {
  const resolved = await deps.store.resolveCoachPost(input);
  if (!resolved) {
    const draft = await deps.store.getCoachDraft(input.id);
    if (draft && draft.status !== "pending") return { ok: false, message: alreadyText(draft.status, draft.decidedBy) };
    return { ok: false, message: "There's nothing to check on this draft any more. Reload the page." };
  }
  if (input.resolution === "posted") return { ok: true, message: "Marked approved: it's in the kudos channel. Nothing was posted again." };
  return approveAnnouncement(deps, { id: input.id, actor: input.actor });
}

/** Approve a giveaway, incentive or spot award proposal: only marked approved (nothing is given). */
export async function approveProposal(store: KudosStore, input: { draft: CoachDraft; actor: string }): Promise<DecisionResult> {
  const r = await store.decideCoachDraft({ id: input.draft.id, decision: "approve", actor: input.actor, reason: null });
  if (!r.acted) return { ok: false, message: alreadyText(r.status, r.decidedBy) };
  return { ok: true, message: `${KIND_LABELS[input.draft.kind]} approved. Nothing was given automatically: carry it out with the links on this page.` };
}

export async function declineDraft(store: KudosStore, input: { id: string; actor: string; reason: string | null }): Promise<DecisionResult> {
  const r = await store.decideCoachDraft({ id: input.id, decision: "decline", actor: input.actor, reason: input.reason });
  if (!r.acted) return { ok: false, message: alreadyText(r.status, r.decidedBy) };
  return { ok: true, message: "Declined." };
}
