"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { assertAdmin } from "@/lib/auth/guards";
import { getOwnerEmails } from "@/lib/auth/owners";
import { afterClaimReview, alreadyText, decideClaim } from "@/lib/challenges/claims";
import { reviewProblem } from "@/lib/challenges/rules";
import { getAdminDeps, getNotificationSlack, getPointsWriter } from "@/lib/data";
import { PointsRuleError } from "@/lib/data/store";
import { isRedemptionAdmin } from "@/lib/redemptions/notify";
import type { ActionResult } from "../../actions";

/**
 * Approve or reject a claim from Admin > Recognition > Challenge claims. The admin is checked
 * (assertAdmin()) and matched to their person row through their own session; the review goes
 * through kudos_review_challenge_claim() (service role after that check), which locks the claim, so
 * of two admins at once one acts and the other is told who did. The claimant's DM, the completion
 * post and the reviewers' DMs follow after the response.
 */
export async function reviewClaimAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await assertAdmin();
  const claimId = formData.get("claimId")?.toString() ?? "";
  const decision = formData.get("decision")?.toString();
  if (decision !== "approve" && decision !== "reject") return { ok: false, message: "Pick approve or reject." };
  const note = formData.get("note")?.toString().trim() ?? "";
  const problem = reviewProblem(decision, note);
  if (problem) return { ok: false, message: `${problem}.` };
  const { store } = await getAdminDeps();
  const admin = await store.getPersonByEmail(user.email);
  if (!admin || !isRedemptionAdmin(admin, await store.getPersonGiving(admin.id), await getOwnerEmails())) {
    return { ok: false, message: "We couldn't match you to a teammate in the directory, so you can't review claims here." };
  }
  const writer = await getPointsWriter();
  let outcome;
  try {
    outcome = await decideClaim(writer, { claimId, admin, decision, note: note || null });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    throw error;
  }
  const slack = getNotificationSlack();
  if (slack) after(() => afterClaimReview({ store: writer, slack }, outcome));
  revalidatePath("/admin/recognition/claims");
  revalidatePath(`/admin/recognition/claims/${claimId}`);
  if (outcome.kind === "already") return { ok: false, message: alreadyText(outcome.claim, outcome.reviewer) };
  return { ok: true, message: decision === "approve" ? "Approved. They'll get a DM." : "Rejected. They'll get a DM with your reason." };
}
