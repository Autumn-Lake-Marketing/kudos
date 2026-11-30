"use server";

import { after } from "next/server";
import type { ActionResult } from "@/app/admin/actions";
import { announceAward } from "@/lib/awards/give";
import { isCountedPerson } from "@/lib/awards/rules";
import { parseGiveForm } from "@/lib/awards/web";
import { getSessionUser } from "@/lib/auth/session";
import { appTimezone } from "@/lib/config";
import { getNotificationSlack, getPointsWriter, getUserStore } from "@/lib/data";
import { PointsRuleError, POINTS_REQUEST_KEY } from "@/lib/data/store";
import { givenText } from "@/lib/slack/awards";

/**
 * Give a spot award on the site. Who gives always comes from the sign-in (matched to their person
 * row on the server), never from the form; kudos_give_award() (service role, after that match)
 * checks the award, the giver's right to give it, the recipient and the budget again under a lock.
 * A new grant is announced in Slack after the response (card + the recipient's DM).
 */
export async function giveAwardAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user?.email || !user.emailVerified || user.signInMethod === "other") return { ok: false, message: "Please sign in to give awards." };
  const requestKey = formData.get("requestKey")?.toString() ?? "";
  if (!POINTS_REQUEST_KEY.test(requestKey)) return { ok: false, message: "This form is out of date. Reload the page and try again." };
  const me = await (await getUserStore()).getPersonByEmail(user.email);
  if (!me || !isCountedPerson(me)) return { ok: false, message: "We couldn't match your sign-in to a teammate in the directory." };
  const fields = {
    awardId: formData.get("awardId")?.toString() ?? "",
    recipientId: formData.get("recipientId")?.toString() ?? "",
    message: formData.get("message")?.toString().trim() ?? "",
  };
  const checked = parseGiveForm(fields, me.id);
  if (!checked.ok) return checked;
  const writer = await getPointsWriter();
  let done;
  try {
    done = await writer.giveAward({ awardId: fields.awardId, giverId: me.id, recipientId: fields.recipientId, message: fields.message, requestKey, timeZone: appTimezone() });
  } catch (error) {
    if (error instanceof PointsRuleError) return { ok: false, message: `${error.message.replace(/\.$/, "")}.` };
    console.error("give award failed", error instanceof Error ? error.name : typeof error);
    return { ok: false, message: "Sorry, the award couldn't be given. Please try again." };
  }
  const slack = getNotificationSlack();
  if (done.given && slack) {
    const grant = done.grant;
    after(async () => {
      const result = await announceAward({ store: writer, slack }, grant);
      if (result.errors.length > 0) console.error("award announce errors", grant.id, result.errors);
    });
  }
  return { ok: true, message: givenText(done.given, done.budgetLeft).replace(/^:trophy: /, "") };
}
