"use server";

import { revalidatePath } from "next/cache";
import { assertFulfilment } from "@/lib/auth/guards";
import { getPointsWriter } from "@/lib/data";
import type { ActionResult } from "../actions";

/**
 * Admin → Overview → Request notifications: the signed-in person's own Slack and email switches
 * for new reward requests and their reminders, and the weekly digest's. Admins and rewards managers (assertFulfilment()).
 * Only ever the caller's own row: the person is matched on the server from the sign-in, never
 * taken from the form, and saved with the service role (kudos_notification_prefs).
 */
export async function saveRequestNotificationsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await assertFulfilment();
  const requestSlack = formData.get("requestSlack") === "on";
  const requestEmail = formData.get("requestEmail") === "on";
  // A page opened before the digest existed has no box for it: leave the saved choice alone.
  const requestDigest = formData.has("hasDigest") ? formData.get("requestDigest") === "on" : undefined;
  try {
    const writer = await getPointsWriter();
    const me = await writer.getPersonByEmail(user.email);
    if (!me) return { ok: false, message: "We couldn't match your sign-in to a teammate, so there's nothing to save." };
    await writer.saveNotificationPrefs({ personId: me.id, requestSlack, requestEmail, ...(requestDigest === undefined ? {} : { requestDigest }) });
  } catch (error) {
    console.error("Couldn't save request notifications:", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Couldn't save your notification settings. Please try again." };
  }
  revalidatePath("/admin/overview");
  const on = [requestSlack ? "Slack" : null, requestEmail ? "email" : null].filter(Boolean);
  const digest = requestDigest === undefined ? "" : requestDigest ? " The weekly digest is on." : " The weekly digest is off.";
  return { ok: true, message: `${on.length > 0 ? `Saved. New requests reach you by ${on.join(" and ")}.` : "Saved. You won't get request notifications (the Requests badge still counts them)."}${digest}` };
}
