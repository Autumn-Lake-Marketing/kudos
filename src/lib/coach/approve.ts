/**
 * An admin's decisions on Coach drafts (server-side; the actions call assertAdmin() first and pass
 * the service-role store). The only paths that carry out a draft:
 *
 * - an announcement is posted once to the kudos channel (claimed first, so two clicks never post
 *   twice; the post's ts is saved with the approval). If Slack refuses, nothing was posted and the
 *   draft keeps waiting with the error; if Slack didn't confirm (a timeout, a server error), the
 *   draft keeps waiting too and the admin is asked to check the channel before trying again;
 * - a giveaway, incentive or spot award proposal is only marked approved: no points, no award, no
 *   Slack post. The admin carries it out on the existing pages (carryOutLinks()).
 */
import type { KudosStore } from "@/lib/data/store";
import type { CoachDraft } from "@/lib/domain/types";
import { postWithGif } from "@/lib/gifs/announce";
import { isAllowedGifUrl } from "@/lib/gifs/hosts";
import type { GifEnv } from "@/lib/gifs/types";
import type { SlackClient } from "@/lib/slack/client";
import { announcementMessage, KIND_LABELS, slackDefinitelyRefused } from "./drafts";

export type DecisionResult = { ok: boolean; message: string };

const alreadyText = (status: string, by: string | null) => `This draft was already ${status}${by ? ` by ${by}` : ""}. Nothing changed.`;

/** The Slack error's code only (never a message that could carry the payload). */
function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[a-z0-9_]{1,60}$/.test(code) ? code : error instanceof Error ? error.name : "unknown";
}

export async function approveAnnouncement(
  deps: { store: KudosStore; slack: SlackClient | null; env: GifEnv },
  input: { id: string; actor: string },
): Promise<DecisionResult> {
  const draft = await deps.store.getCoachDraft(input.id);
  if (!draft) return { ok: false, message: "That draft doesn't exist." };
  if (draft.kind !== "announcement") return { ok: false, message: "Only an announcement is posted." };
  if (draft.status !== "pending") return { ok: false, message: alreadyText(draft.status, draft.decidedBy) };
  const settings = await deps.store.getSettings();
  if (!settings.kudosChannelId) return { ok: false, message: "Pick the kudos channel in Settings first. Nothing was posted." };
  if (!deps.slack) return { ok: false, message: "Slack isn't connected (no bot token), so nothing was posted." };
  if (draft.gifUrl && !isAllowedGifUrl(draft.gifUrl, deps.env)) return { ok: false, message: "Its GIF isn't on the allowed list any more. Edit the draft to pick another GIF or none. Nothing was posted." };

  const claim = await deps.store.claimCoachPost(draft.id, input.actor);
  if (!claim.claimed) {
    return { ok: false, message: claim.reason === "busy" ? `${claim.decidedBy ?? "Another admin"} is posting it right now. Reload in a minute.` : alreadyText(claim.status, claim.decidedBy) };
  }
  // What's posted is the draft as it is now (an edit can't land while the claim is held).
  const current = (await deps.store.getCoachDraft(draft.id)) ?? draft;
  let posted: { channel: string; ts: string };
  try {
    const [people, groups] = await Promise.all([
      current.audiencePersonIds.length > 0 ? deps.store.listPeople() : Promise.resolve([]),
      current.audienceGroupIds.length > 0 ? deps.store.listGroups() : Promise.resolve([]),
    ]);
    const message = announcementMessage(current, { people, groups });
    const gif = current.gifUrl ? { id: current.gifCuratedId ?? "coach", url: current.gifUrl, alt: current.gifAlt ?? "GIF" } : null;
    posted = await postWithGif(deps.slack, { channel: settings.kudosChannelId, ...message }, gif);
  } catch (error) {
    const code = codeOf(error);
    const text = slackDefinitelyRefused(error)
      ? `Slack refused the post (${code}). Nothing was posted.`
      : `Slack didn't confirm the post (${code}). Check the kudos channel before approving again.`;
    await deps.store.releaseCoachPost({ id: draft.id, actor: input.actor, error: text }).catch(() => undefined);
    console.error("coach announcement post failed", code);
    return { ok: false, message: `${text} The draft is still waiting.` };
  }
  let saved = false;
  try {
    saved = await deps.store.finishCoachPost({ id: draft.id, actor: input.actor, channel: posted.channel, ts: posted.ts });
  } catch (error) {
    console.error("coach announcement approval not saved", error instanceof Error ? error.name : typeof error);
  }
  if (!saved) {
    // Keep the draft and the channel in step: take the post back, give the claim back.
    await deps.slack.deleteMessage(posted).catch(() => undefined);
    await deps.store.releaseCoachPost({ id: draft.id, actor: input.actor, error: "The approval couldn't be saved, so the post was taken down." }).catch(() => undefined);
    return { ok: false, message: "The approval couldn't be saved, so the post was taken down. The draft is still waiting; try again." };
  }
  return { ok: true, message: "Approved and posted in the kudos channel." };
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
