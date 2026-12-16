"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { approveAnnouncement, approveProposal, declineDraft } from "@/lib/coach/approve";
import { checkAudience, checkDraftText, checkSuggestedPoints, isUuid } from "@/lib/coach/drafts";
import { MAX_DECLINE_REASON } from "@/lib/coach/limits";
import { curatedGifIndex } from "@/lib/coach/read-tools";
import { getCoachStore, getNotificationSlack } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { isAllowedGifUrl, publicGifEnv } from "@/lib/gifs/hosts";
import { cleanMessage } from "@/lib/qr/text";

/**
 * Admin > Recognition > Coach drafts (admins and super admins; assertAdmin() on every action, then
 * the service role): edit a waiting draft, decline it, or approve it. Approving an announcement
 * posts it once to the kudos channel; approving a proposal only marks it approved (no points, no
 * award: the admin carries it out on the existing pages).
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
  const text = checkDraftText({ title: formData.get("title")?.toString() ?? "", body: formData.get("body")?.toString() ?? "" }, { titleRequired: draft.kind !== "announcement" });
  if (!text.ok) return { ok: false, message: `${text.error}.` };
  let suggestedPoints: number | null = null;
  if (draft.kind !== "announcement") {
    const raw = formData.get("suggestedPoints")?.toString().trim().replace(/,/g, "") ?? "";
    suggestedPoints = raw === "" ? null : Number(raw);
    const problem = checkSuggestedPoints(suggestedPoints);
    if (problem) return { ok: false, message: `${problem}.` };
  }
  const [people, groups] = await Promise.all([store.listPeople(), store.listGroups()]);
  const who = checkAudience({ personIds: formData.getAll("personIds").map(String), groupIds: formData.getAll("groupIds").map(String) }, { people, groups });
  if (!who.ok) return { ok: false, message: `${who.error}. Reload the page and try again.` };
  // The GIF: keep it, none, or one of the curated GIFs (checked against the allowlist again).
  const env = publicGifEnv();
  const pick = formData.get("gif")?.toString() ?? "keep";
  let gif = { gifUrl: draft.gifUrl, gifAlt: draft.gifAlt, gifCuratedId: draft.gifCuratedId };
  if (pick === "none") gif = { gifUrl: null, gifAlt: null, gifCuratedId: null };
  else if (pick.startsWith("curated:")) {
    const found = (await curatedGifIndex({ store, env })).get(pick.slice("curated:".length));
    if (!found) return { ok: false, message: "That GIF isn't one of the curated GIFs any more. Pick another." };
    gif = { gifUrl: found.url, gifAlt: found.alt, gifCuratedId: pick.slice("curated:".length) };
  } else if (pick !== "keep") return { ok: false, message: "Pick a GIF from the list." };
  if (gif.gifUrl && !isAllowedGifUrl(gif.gifUrl, env)) return { ok: false, message: "Its GIF isn't on the allowed list any more. Pick another GIF or none." };
  try {
    const edited = await store.editCoachDraft(
      id,
      { title: text.value.title, body: text.value.body, ...gif, audiencePersonIds: who.personIds, audienceGroupIds: who.groupIds, suggestedPoints },
      admin.email,
    );
    if (!edited) return { ok: false, message: "This draft isn't waiting any more (or is being posted right now). Nothing changed." };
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
        ? await approveAnnouncement({ store, slack: getNotificationSlack(), env: publicGifEnv() }, { id, actor: admin.email })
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
