/**
 * QR notes in Slack (no new scopes or commands): Approve / Reject / Mark spam on a moderator's DM
 * (Reject and spam ask first, in Slack's own confirm dialog). The click is acked at once and
 * handled after (defer()); who clicked is the verified Slack user, checked as a moderator (an owner,
 * or a counted admin / super admin) before any write; the database's row lock decides between two
 * clicks, and the loser is told who got there first through response_url.
 */
import { PointsRuleError } from "@/lib/data/store";
import { afterQrDecision, alreadyDecidedText, decideQr, type QrDecision } from "@/lib/qr/moderation";
import { redemptionAdminBySlackId } from "@/lib/redemptions/notify";
import type { SlackHandlerDeps } from "./handlers";
import { QR_APPROVE_ACTION_ID, QR_REJECT_ACTION_ID, QR_SPAM_ACTION_ID } from "./ids";
import { escapeMrkdwn, mention } from "./mrkdwn";

export const ONLY_MODERATORS_TEXT = "Only Kudos admins can approve QR notes.";

const DECISIONS: Record<string, QrDecision> = { [QR_APPROVE_ACTION_ID]: "approve", [QR_REJECT_ACTION_ID]: "reject", [QR_SPAM_ACTION_ID]: "spam" };

export interface QrButtonPayload {
  user?: { id: string };
  response_url?: string;
  actions?: { action_id?: string; value?: string }[];
}

/** A moderator's button on a QR note DM. Null = not one of these buttons. */
export async function handleQrButton(deps: SlackHandlerDeps, payload: QrButtonPayload): Promise<Response | null> {
  const action = payload.actions?.[0];
  const decision = DECISIONS[action?.action_id ?? ""];
  if (!decision) return null;
  const id = (action?.value ?? "").trim();
  const userId = payload.user?.id ?? "";
  if (!id || !userId) return new Response(null, { status: 200 });
  const responseUrl = payload.response_url ?? "";
  const reply = async (text: string) => {
    if (responseUrl) await deps.slack.respond(responseUrl, { text, response_type: "ephemeral", replace_original: false });
  };
  deps.defer(async () => {
    try {
      const admin = await redemptionAdminBySlackId(deps.store, userId);
      if (!admin) return void (await reply(ONLY_MODERATORS_TEXT));
      const outcome = await decideQr(deps.store, { id, admin, decision, note: null });
      await afterQrDecision(deps, outcome);
      if (outcome.kind === "already") {
        const who = outcome.moderator ? mention(outcome.moderator) : outcome.recognition.moderatedBy ? escapeMrkdwn(outcome.recognition.moderatedBy) : null;
        await reply(alreadyDecidedText(outcome.recognition, who));
      }
    } catch (error) {
      if (error instanceof PointsRuleError) return void (await reply(`${error.message.replace(/\.$/, "")}.`));
      await reply("Sorry, something went wrong. Please try again, or use the QR inbox on the Kudos site.");
      throw error;
    }
  });
  return new Response(null, { status: 200 });
}
