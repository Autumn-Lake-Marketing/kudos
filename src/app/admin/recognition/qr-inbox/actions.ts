"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { ActionResult } from "@/app/admin/actions";
import { assertAdmin } from "@/lib/auth/guards";
import { getOwnerEmails } from "@/lib/auth/owners";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { afterQrDecision, alreadyDecidedText, decideQr, type QrDecision } from "@/lib/qr/moderation";
import { charLength, MAX_QR_NOTE } from "@/lib/qr/text";
import { isRedemptionAdmin } from "@/lib/redemptions/notify";

const DONE_TEXT: Record<QrDecision, string> = {
  approve: "Approved. It's being posted in the kudos channel, and they'll get a DM.",
  reject: "Rejected. Nothing was posted.",
  spam: "Marked as spam. Nothing was posted, and that sender can't send notes on this code for 24 hours.",
};

/**
 * Approve, reject or mark spam from Admin > Recognition > QR inbox. The admin is checked
 * (assertAdmin()) and matched to their person row through their own session; the decision goes
 * through kudos_qr_moderate() (service role after that check), which locks the note, so of two
 * admins at once one acts and the other is told who did. The post, the DMs and the moderators'
 * redraw follow after the response.
 */
export async function moderateQrAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await assertAdmin();
  const id = formData.get("id")?.toString() ?? "";
  const decision = formData.get("decision")?.toString();
  if (decision !== "approve" && decision !== "reject" && decision !== "spam") return { ok: false, message: "Pick approve, reject or spam." };
  const note = (formData.get("note")?.toString() ?? "").replace(/\r\n?/g, "\n").trim();
  if (charLength(note) > MAX_QR_NOTE) return { ok: false, message: `Keep the note to ${MAX_QR_NOTE} characters.` };
  const { store } = await getAdminDeps();
  const admin = await store.getPersonByEmail(user.email);
  if (!admin || !isRedemptionAdmin(admin, await store.getPersonGiving(admin.id), await getOwnerEmails())) {
    return { ok: false, message: "We couldn't match you to a teammate in the directory, so you can't moderate notes here." };
  }
  const writer = await getPointsWriter();
  let outcome;
  try {
    outcome = await decideQr(writer, { id, admin, decision, note: note || null });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    throw error;
  }
  const slack = getNotificationSlack();
  if (slack) after(() => afterQrDecision({ store: writer, slack }, outcome));
  revalidatePath("/admin/recognition/qr-inbox");
  if (outcome.kind === "already") {
    const who = outcome.moderator ? (outcome.moderator.realName ?? outcome.moderator.displayName) : outcome.recognition.moderatedBy;
    return { ok: false, message: alreadyDecidedText(outcome.recognition, who) };
  }
  if (decision === "approve") {
    const channel = slack ? (await writer.getSettings()).kudosChannelId : null;
    if (outcome.recognition.mode === "internal") return { ok: true, message: channel ? "Approved. It's sent as a kudos from them and is being posted in the kudos channel." : "Approved. It's sent as a kudos from them; nothing is posted in Slack until a kudos channel is set." };
    return { ok: true, message: channel ? DONE_TEXT.approve : "Approved. It shows on their Feedback page; nothing is posted in Slack until a kudos channel is set." };
  }
  return { ok: true, message: DONE_TEXT[decision] };
}
