"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { ActionResult } from "@/app/admin/actions";
import { isCountedPerson } from "@/lib/awards/rules";
import { getSessionUser } from "@/lib/auth/session";
import { notifyReviewers, refreshClaimMessages } from "@/lib/challenges/claims";
import { checkEvidenceFile, cleanFileName, evidencePath } from "@/lib/challenges/evidence";
import { claimProblem } from "@/lib/challenges/rules";
import { getNotificationSlack, getPointsWriter, getUserStore } from "@/lib/data";
import { PointsRuleError, POINTS_REQUEST_KEY } from "@/lib/data/store";
import type { Person } from "@/lib/domain/types";

/** The signed-in teammate (matched by their verified email on the server), or a message why not. */
async function signedInTeammate(): Promise<{ ok: true; me: Person } | { ok: false; message: string }> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified || user.signInMethod === "other") return { ok: false, message: "Please sign in first." };
  const me = await (await getUserStore()).getPersonByEmail(user.email);
  if (!me || !isCountedPerson(me)) return { ok: false, message: "We couldn't match your sign-in to a teammate in the directory." };
  return { ok: true, me };
}

/**
 * Claim a challenge on the site. Who claims always comes from the sign-in, never the form; the
 * challenge must be one they can see (their own session, so RLS decides). A file is checked
 * (size, and its type from its bytes), uploaded by the server to the private bucket under their own
 * folder, then kudos_submit_challenge_claim() (service role) checks the window, audience, limit and
 * evidence again; if it refuses, the file is removed. A new claim DMs the reviewers after the
 * response.
 */
export async function submitClaimAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const who = await signedInTeammate();
  if (!who.ok) return who;
  const { me } = who;
  const requestKey = formData.get("requestKey")?.toString() ?? "";
  if (!POINTS_REQUEST_KEY.test(requestKey)) return { ok: false, message: "This form is out of date. Reload the page and try again." };
  const challengeId = formData.get("challengeId")?.toString() ?? "";
  const challenge = challengeId ? await (await getUserStore()).getChallenge(challengeId) : null;
  if (!challenge) return { ok: false, message: "That challenge isn't there anymore, or isn't open to you." };
  const note = formData.get("note")?.toString().trim() ?? "";
  const url = formData.get("evidenceUrl")?.toString().trim() || null;
  const upload = formData.get("evidenceFile");
  const file = upload instanceof File && upload.size > 0 ? upload : null;
  const problem = claimProblem(challenge, { note, url, file: file !== null });
  if (problem) return { ok: false, message: `${problem}.` };
  const writer = await getPointsWriter();
  let path: string | null = null;
  if (file) {
    const checked = await checkEvidenceFile(file);
    if (!checked.ok) return checked;
    path = evidencePath(me.id, randomUUID(), checked.contentType);
    try {
      await writer.uploadEvidence(path, file, checked.contentType);
    } catch (error) {
      console.error("evidence upload failed", me.id, error instanceof Error ? error.name : typeof error);
      return { ok: false, message: "The file couldn't be uploaded. Please try again, or add a link instead." };
    }
  }
  let done;
  try {
    done = await writer.submitChallengeClaim({ challengeId, personId: me.id, note, evidenceUrl: url, evidencePath: path, evidenceName: file ? cleanFileName(file.name) : null, requestKey });
  } catch (error) {
    if (error instanceof PointsRuleError) {
      // Refused by the database (nothing saved): the uploaded file isn't kept.
      if (path) await writer.removeEvidence(path).catch(() => undefined);
      return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    }
    // Anything else (e.g. the reply was lost): the claim may have been saved, so its file stays.
    console.error("claim failed", challengeId, error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Sorry, we couldn't confirm your claim. Check Your claims before sending it again." };
  }
  const slack = getNotificationSlack();
  const claim = done.claim;
  if (!done.submitted) {
    if (path) await writer.removeEvidence(path).catch(() => undefined);
    // The first send's reply was lost before the reviewers were told: tell them now.
    if (slack && claim.status === "submitted" && (await writer.listClaimAdminMessages(claim.id)).length === 0) {
      after(async () => {
        const result = await notifyReviewers({ store: writer, slack }, claim);
        if (result.errors.length > 0) console.error("claim notice errors", claim.id, result.errors);
      });
    }
    return { ok: true, message: "That claim was already sent, so nothing changed." };
  }
  if (slack) {
    after(async () => {
      const result = await notifyReviewers({ store: writer, slack }, claim);
      if (result.errors.length > 0) console.error("claim notice errors", claim.id, result.errors);
    });
  }
  revalidatePath(`/challenges/${challengeId}`);
  revalidatePath("/challenges");
  return { ok: true, message: "Claim sent! An admin will review it, and you'll get a Slack DM with the result." };
}

/** Take back your own waiting claim. */
export async function withdrawClaimAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const who = await signedInTeammate();
  if (!who.ok) return who;
  const claimId = formData.get("claimId")?.toString() ?? "";
  const writer = await getPointsWriter();
  let done;
  try {
    done = await writer.withdrawChallengeClaim({ claimId, personId: who.me.id });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    throw error;
  }
  if (!done.withdrawn) return { ok: false, message: "It was already reviewed, so it can't be withdrawn." };
  const slack = getNotificationSlack();
  if (slack) {
    after(async () => {
      const result = await refreshClaimMessages({ store: writer, slack }, claimId);
      if (result.errors.length > 0) console.error("claim message update errors", claimId, result.errors);
    });
  }
  revalidatePath(`/challenges/${done.claim.challengeId}`);
  revalidatePath("/challenges");
  return { ok: true, message: "Withdrawn." };
}
