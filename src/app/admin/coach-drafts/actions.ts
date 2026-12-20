"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { approveAnnouncement, approveProposal, declineDraft, resolveUncertainPost, scheduleAnnouncement, unscheduleAnnouncement } from "@/lib/coach/approve";
import { checkGifUrl } from "@/lib/coach/gif";
import { checkAudience, checkDraftText, checkSuggestedPoints, isUuid } from "@/lib/coach/drafts";
import { MAX_DECLINE_REASON } from "@/lib/coach/limits";
import { parseScheduleInput } from "@/lib/coach/schedule";
import { appTimezone } from "@/lib/config";
import { getCoachStore, getNotificationSlack } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { cleanMessage } from "@/lib/qr/text";

/**
 * Admin > Recognition > Coach drafts (admins and super admins; assertAdmin() on every action, then
 * the service role): edit a waiting draft (an announcement's GIF link too: kept, removed or
 * replaced by another checked link), decline it, or approve it. An announcement is approved by
 * "Post now" (posted once to the kudos channel right away, approveCoachDraftAction; also on a
 * scheduled one) or "Schedule for later" (a date and time in KUDOS_TIMEZONE; the coach-scheduled
 * cron posts it then: scheduleCoachDraftAction, which also reschedules with mode "reschedule", and
 * unscheduleCoachDraftAction). Approving a proposal only marks it approved (no points, no award:
 * the admin carries it out on the existing pages). After a post Slack didn't confirm, an admin says
 * whether it's in the channel (resolveCoachPostAction).
 */

function refresh(id: string) {
  revalidatePath("/admin/coach-drafts");
  revalidatePath(`/admin/coach-drafts/${id}`);
}

const idOf = (formData: FormData) => {
  const id = formData.get("id")?.toString() ?? "";
  return isUuid(id) ? id.toLowerCase() : null;
};

export async function editCoachDraftAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = idOf(formData);
  if (!id) return { ok: false, message: "That draft doesn't exist." };
  const store = getCoachStore();
  const draft = await store.getCoachDraft(id);
  if (!draft) return { ok: false, message: "That draft doesn't exist." };
  if (draft.status !== "pending") return { ok: false, message: `This draft was already ${draft.status}. Nothing changed.` };
  if (draft.postUncertain) return { ok: false, message: "This draft is held: check the kudos channel and answer above first. Nothing changed." };
  const text = checkDraftText({ title: formData.get("title")?.toString() ?? "", body: formData.get("body")?.toString() ?? "" }, { titleRequired: draft.kind !== "announcement", forSlack: draft.kind === "announcement" });
  if (!text.ok) return { ok: false, message: `${text.error}.` };
  let suggestedPoints: number | null = null;
  if (draft.kind !== "announcement") {
    const raw = formData.get("suggestedPoints")?.toString().trim().replace(/,/g, "") ?? "";
    suggestedPoints = raw === "" ? null : Number(raw);
    const problem = checkSuggestedPoints(suggestedPoints);
    if (problem) return { ok: false, message: `${problem}.` };
  }
  // The GIF (announcements only): removed, kept as it is, or replaced by a link that passes the checks.
  let gifUrl: string | null = null;
  if (draft.kind === "announcement" && formData.get("removeGif") !== "on") {
    const raw = formData.get("gifUrl")?.toString().trim() ?? "";
    if (raw && raw !== draft.gifUrl) {
      const gif = await checkGifUrl(raw);
      if (!gif.ok) return { ok: false, message: `${gif.error}.` };
    }
    gifUrl = raw || null;
  }
  const [people, groups] = await Promise.all([store.listPeople(), store.listGroups()]);
  const who = checkAudience({ personIds: formData.getAll("personIds").map(String), groupIds: formData.getAll("groupIds").map(String) }, { people, groups });
  if (!who.ok) return { ok: false, message: `${who.error}. Reload the page and try again.` };
  try {
    const edited = await store.editCoachDraft(
      id,
      { title: text.value.title, body: text.value.body, gifUrl, audiencePersonIds: who.personIds, audienceGroupIds: who.groupIds, suggestedPoints },
      admin.email,
    );
    if (!edited) return { ok: false, message: "This draft isn't waiting any more, is being posted, or is held until someone checks the kudos channel. Reload the page. Nothing changed." };
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("coach draft not edited", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't save the draft. Please try again." };
  }
  refresh(id);
  return { ok: true, message: "Saved." };
}

export async function approveCoachDraftAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = idOf(formData);
  if (!id) return { ok: false, message: "That draft doesn't exist." };
  const store = getCoachStore();
  try {
    const draft = await store.getCoachDraft(id);
    if (!draft) return { ok: false, message: "That draft doesn't exist." };
    const result =
      draft.kind === "announcement"
        ? await approveAnnouncement({ store, slack: getNotificationSlack() }, { id, actor: admin.email })
        : await approveProposal(store, { draft, actor: admin.email });
    refresh(id);
    return result;
  } catch (error) {
    refresh(id);
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("coach draft not approved", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't approve the draft. Reload the page to check it, then try again." };
  }
}

export async function declineCoachDraftAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = idOf(formData);
  if (!id) return { ok: false, message: "That draft doesn't exist." };
  const reason = cleanMessage(formData.get("reason")?.toString() ?? "");
  if ([...reason].length > MAX_DECLINE_REASON) return { ok: false, message: `Keep the reason to ${MAX_DECLINE_REASON} characters.` };
  try {
    const result = await declineDraft(getCoachStore(), { id, actor: admin.email, reason: reason || null });
    refresh(id);
    return result;
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("coach draft not declined", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't decline the draft. Please try again." };
  }
}

/**
 * After a post Slack didn't confirm: "posted" (it's in the kudos channel: approved, nothing posted
 * again) or "not_posted" (it isn't: posted now, once). Only one admin's answer counts.
 */
export async function resolveCoachPostAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = idOf(formData);
  if (!id) return { ok: false, message: "That draft doesn't exist." };
  const resolution = formData.get("resolution")?.toString();
  if (resolution !== "posted" && resolution !== "not_posted") return { ok: false, message: "Say whether it's in the channel." };
  try {
    const result = await resolveUncertainPost({ store: getCoachStore(), slack: getNotificationSlack() }, { id, actor: admin.email, resolution });
    refresh(id);
    return result;
  } catch (error) {
    refresh(id);
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("coach post not resolved", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't save that. Reload the page to check the draft, then try again." };
  }
}

/**
 * "Schedule for later" on a waiting announcement, or "Reschedule" on a scheduled one (mode =
 * "reschedule"): the date and time are read in KUDOS_TIMEZONE; a time in the past or more than a
 * year ahead is refused. Nothing is posted now.
 */
export async function scheduleCoachDraftAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await assertAdmin();
  const id = idOf(formData);
  if (!id) return { ok: false, message: "That draft doesn't exist." };
  const timeZone = appTimezone();
  const when = parseScheduleInput({ date: formData.get("date")?.toString() ?? "", time: formData.get("time")?.toString() ?? "" }, { now: new Date(), timeZone });
  if (!when.ok) return { ok: false, message: when.error };
  try {
    const result = await scheduleAnnouncement(
      { store: getCoachStore(), slack: getNotificationSlack() },
      { id, actor: admin.email, at: when.at, timeZone, reschedule: formData.get("mode") === "reschedule" },
    );
    refresh(id);
    return result;
  } catch (error) {
    refresh(id);
    console.error("coach draft not scheduled", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't save the schedule. Reload the page to check the draft, then try again." };
  }
}

/** "Cancel schedule": the announcement waits again as a plain draft (edit, post, schedule or decline it). */
export async function unscheduleCoachDraftAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await assertAdmin();
  const id = idOf(formData);
  if (!id) return { ok: false, message: "That draft doesn't exist." };
  try {
    const result = await unscheduleAnnouncement(getCoachStore(), { id, timeZone: appTimezone() });
    refresh(id);
    return result;
  } catch (error) {
    refresh(id);
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("coach draft not unscheduled", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't cancel the schedule. Reload the page to check the draft, then try again." };
  }
}
