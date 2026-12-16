/**
 * An admin's decisions on Coach drafts (server-side; the actions call assertAdmin() first and pass
 * the service-role store). The only paths that carry out a draft:
 *
 * - an announcement is posted once to the kudos channel (text, and its GIF as an image block with
 *   alt text), claimed first so two clicks never post twice; the post's ts is saved with the
 *   approval. If Slack refuses, nothing was posted and the draft keeps waiting with the error. If
 *   Slack didn't confirm (a timeout, a server error), or the post went out but neither its approval
 *   could be saved nor the post taken down, the draft is held (post_uncertain): nothing is posted
 *   again until an admin checks the channel and says whether it's there (resolveUncertainPost());
 * - a giveaway, incentive or spot award proposal is only marked approved: no points, no award, no
 *   Slack post. The admin carries it out on the existing pages (carryOutLinks()).
 */
import type { KudosStore } from "@/lib/data/store";
import type { CoachDraft } from "@/lib/domain/types";
import { postWithGif } from "@/lib/gifs/announce";
import type { SlackClient } from "@/lib/slack/client";
import { announcementMessage, announcementProblem, KIND_LABELS, slackDefinitelyRefused } from "./drafts";
import { gifAltText } from "./gif";

export type DecisionResult = { ok: boolean; message: string };

/** A post Slack didn't confirm is held: nothing is posted until an admin checks the channel. */
export const UNCERTAIN_TEXT = "Slack didn't confirm an earlier post of this draft. Check the kudos channel, then say whether it's there on this page. Nothing was posted.";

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
  if (!claim.claimed) {
    if (claim.reason === "busy") return { ok: false, message: `${claim.decidedBy ?? "Another admin"} is posting it right now. Reload in a minute.` };
    if (claim.reason === "uncertain") return { ok: false, message: UNCERTAIN_TEXT };
    return { ok: false, message: alreadyText(claim.status, claim.decidedBy) };
  }
  // What's posted is the draft as it is now (an edit can't land while the claim is held).
  const current = (await deps.store.getCoachDraft(draft.id)) ?? draft;
  // Giving the claim back (tried twice). If it can't be saved, the claim stays and runs out; a claim
  // left past its lease is held as "may be in the channel" too, so nothing is ever posted twice.
  const release = async (error: string, uncertain: boolean) => {
    for (let i = 0; i < 2; i++) {
      if (await deps.store.releaseCoachPost({ id: draft.id, actor: input.actor, error, uncertain }).catch(() => false)) return true;
    }
    return false;
  };
  const tooLong = announcementProblem(current);
  if (tooLong) {
    await release(tooLong, false);
    return { ok: false, message: `${tooLong}. Nothing was posted.` };
  }
  let posted: { channel: string; ts: string };
  try {
    const [people, groups] = await Promise.all([
      current.audiencePersonIds.length > 0 ? deps.store.listPeople() : Promise.resolve([]),
      current.audienceGroupIds.length > 0 ? deps.store.listGroups() : Promise.resolve([]),
    ]);
    const message = { channel: settings.kudosChannelId, ...announcementMessage(current, { people, groups }) };
    // The GIF as an image block with alt text; if Slack refuses it (nothing posted), the text alone.
    const gif = current.gifUrl ? { id: current.id, url: current.gifUrl, alt: gifAltText(current) } : null;
    posted = await postWithGif(deps.slack, message, gif);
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
  let saved = false;
  try {
    saved = await deps.store.finishCoachPost({ id: draft.id, actor: input.actor, channel: posted.channel, ts: posted.ts });
  } catch (error) {
    console.error("coach announcement approval not confirmed", error instanceof Error ? error.name : typeof error);
  }
  if (saved) return { ok: true, message: "Approved and posted in the kudos channel." };
  // The save may have gone through with its answer lost: if the draft holds this post, it's done.
  let after: CoachDraft | null;
  try {
    after = await deps.store.getCoachDraft(draft.id);
  } catch {
    // We can't tell whether the approval was saved: keep the post, hold the draft.
    const text = "The post went out but its approval couldn't be confirmed. It's in the kudos channel.";
    await release(text, true);
    return { ok: false, message: `${text} Reload this page, then say whether it's there.` };
  }
  if (after?.status === "approved" && after.resultTs === posted.ts && after.resultChannel === posted.channel) {
    return { ok: true, message: "Approved and posted in the kudos channel." };
  }
  // Read back and not saved: keep the draft and the channel in step by taking the post back. Only
  // say it's down once Slack says so; otherwise hold the draft until an admin checks the channel.
  const deleted = await deps.slack.deleteMessage(posted).then(
    () => true,
    () => false,
  );
  if (deleted) {
    await release("The approval couldn't be saved, so the post was taken down.", false);
    return { ok: false, message: "The approval couldn't be saved, so the post was taken down. The draft is still waiting; try again." };
  }
  const text = "The approval couldn't be saved and the post couldn't be taken down. It's in the kudos channel.";
  await release(text, true);
  return { ok: false, message: `${text} Check the channel, then say whether it's there on this page.` };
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
