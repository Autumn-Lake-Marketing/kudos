/**
 * The buttons on redemption messages (POST /api/slack/interactions, already signature-verified):
 * Approve / Decline (return points) and Mark redeemed on the admins' DMs, and Cancel request on
 * the requester's "We got your request" DM.
 *
 * Slack is answered at once (an empty 200); the work runs right after (defer) and any reply is an
 * ephemeral message through the click's response_url. Who clicked comes from the verified
 * payload's user id only: an admin button checks they handle requests (an owner, admin, super
 * admin or rewards manager: requestHandlerBySlackId()) before anything is written (anyone else is
 * told so and nothing changes), and a cancel must come from the
 * requester (the database checks it again). The database's row lock decides between two clicks.
 */
import { PointsRuleError } from "@/lib/data/store";
import {
  cancelFromSlack,
  CANCEL_NOT_YOURS_TEXT,
  decideRedemption,
  markRedeemedFromSlack,
  notCancelledText,
} from "@/lib/redemptions/approvals";
import { handledText, requestHandlerBySlackId, statusDm } from "@/lib/redemptions/notify";
import type { SlackHandlerDeps } from "./handlers";
import { APPROVE_ACTION_ID, CANCEL_ACTION_ID, DECLINE_ACTION_ID, MARK_REDEEMED_ACTION_ID } from "./ids";

export const ONLY_ADMINS_TEXT = "Only Kudos admins and rewards managers can do this.";
export const ALREADY_REDEEMED_TEXT = "Already marked redeemed. Nothing changed.";
const SOMETHING_WRONG_TEXT = "Sorry, something went wrong. Please try again, or use the request's page on the Kudos site.";

export const REDEMPTION_BUTTON_IDS: readonly string[] = [APPROVE_ACTION_ID, DECLINE_ACTION_ID, MARK_REDEEMED_ACTION_ID, CANCEL_ACTION_ID];

export interface ButtonPayload {
  user?: { id: string };
  /** Where the clicked message is (chat.update replaces the requester's DM). */
  channel?: { id: string };
  message?: { ts?: string };
  response_url?: string;
  actions?: { action_id?: string; value?: string }[];
}

/** A redemption button: answered at once, handled after. Null = not one of these buttons. */
export function handleRedemptionButton(deps: SlackHandlerDeps, payload: ButtonPayload): Response | null {
  const action = payload.actions?.[0];
  const actionId = action?.action_id ?? "";
  if (!REDEMPTION_BUTTON_IDS.includes(actionId)) return null;
  const redemptionId = (action?.value ?? "").trim();
  const userId = payload.user?.id ?? "";
  const responseUrl = payload.response_url ?? "";
  const reply = async (text: string) => {
    if (responseUrl) await deps.slack.respond(responseUrl, { text, response_type: "ephemeral", replace_original: false });
  };

  deps.defer(async () => {
    if (!redemptionId || !userId) return;
    try {
      if (actionId === CANCEL_ACTION_ID) {
        const outcome = await cancelFromSlack(deps, { redemptionId, slackUserId: userId });
        if (outcome.kind === "refused") return void (await reply(CANCEL_NOT_YOURS_TEXT));
        if (outcome.kind === "unchanged") return void (await reply(notCancelledText(outcome.redemption)));
        // Their DM (a message the app posted) becomes the "cancelled" one: no Cancel button, a
        // Redeem another reward button.
        const dm = statusDm(outcome.redemption, null);
        const channel = payload.channel?.id;
        const ts = payload.message?.ts;
        try {
          if (channel && ts) await deps.slack.updateMessage({ channel, ts, ...dm });
          else if (responseUrl) await deps.slack.respond(responseUrl, { ...dm, replace_original: true });
        } catch (error) {
          // It's cancelled either way: say so instead of "something went wrong".
          console.error("couldn't update the cancelled request's DM", redemptionId, error instanceof Error ? error.message : typeof error);
          await reply(dm.text);
        }
        return;
      }

      // Admin buttons: only someone who handles requests (admins and rewards managers), checked
      // before anything is written.
      const admin = await requestHandlerBySlackId(deps.store, userId);
      if (!admin) return void (await reply(ONLY_ADMINS_TEXT));
      if (actionId === MARK_REDEEMED_ACTION_ID) {
        const done = await markRedeemedFromSlack(deps, { redemptionId, admin });
        if (!done.redeemed) await reply(ALREADY_REDEEMED_TEXT);
        return;
      }
      const outcome = await decideRedemption(deps, { redemptionId, action: actionId === APPROVE_ACTION_ID ? "approve" : "decline", admin });
      if (outcome.kind === "already") await reply(handledText(outcome.redemption, outcome.decider));
    } catch (error) {
      if (error instanceof PointsRuleError) return void (await reply(`${error.message.replace(/\.$/, "")}.`));
      await reply(SOMETHING_WRONG_TEXT);
      throw error;
    }
  });
  return new Response(null, { status: 200 });
}
