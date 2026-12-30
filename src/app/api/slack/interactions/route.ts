import { slackJson } from "@/lib/slack/blockkit";
import { getSlackDeps } from "@/lib/slack/deps";
import { handleInteraction } from "@/lib/slack/handlers";
import { readVerifiedSlackRequest } from "@/lib/slack/verify";
import { AWARD_MODAL_CALLBACK_ID, CHALLENGE_CLAIM_CALLBACK_ID, CLAIM_REJECT_CALLBACK_ID, REDEEM_CONFIRM_CALLBACK_ID, REDEEM_MODAL_CALLBACK_ID, SURVEY_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { CLAIM_FAILED_TEXT, claimNotice } from "@/lib/slack/challenges";
import { AWARD_FAILED_TEXT, awardNotice } from "@/lib/slack/awards";
import { SURVEY_FAILED_TEXT, surveyNotice } from "@/lib/slack/surveys";
import { noticeModal } from "@/lib/slack/redeem";
import { readKudosModal } from "@/lib/slack/views";

export const dynamic = "force-dynamic";

/**
 * Interactivity endpoint: message shortcut, template buttons in the form, modal submissions, the
 * redemption buttons (Approve / Decline / Mark redeemed / Cancel request) and the redeem modal.
 */
export async function POST(request: Request) {
  const verified = await readVerifiedSlackRequest(request);
  if (!verified.ok) return verified.response;

  let payload: Parameters<typeof handleInteraction>[1];
  try {
    payload = JSON.parse(new URLSearchParams(verified.rawBody).get("payload") ?? "");
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  try {
    return await handleInteraction(getSlackDeps(), payload);
  } catch (error) {
    const callback = payload.view?.callback_id;
    // A survey's answers never reach a log: the error's name only, and a survey notice.
    if (payload.type === "view_submission" && callback === SURVEY_MODAL_CALLBACK_ID) {
      console.error("survey submit failed", error instanceof Error ? error.name : typeof error);
      return slackJson({ response_action: "update", view: surveyNotice(SURVEY_FAILED_TEXT) });
    }
    console.error("interaction failed", error);
    if (payload.type === "view_submission" && callback === AWARD_MODAL_CALLBACK_ID) {
      return slackJson({ response_action: "update", view: awardNotice(AWARD_FAILED_TEXT) });
    }
    if (payload.type === "view_submission" && callback === CHALLENGE_CLAIM_CALLBACK_ID) {
      return slackJson({ response_action: "update", view: claimNotice(CLAIM_FAILED_TEXT) });
    }
    if (payload.type === "view_submission" && callback === CLAIM_REJECT_CALLBACK_ID) {
      return slackJson({ response_action: "update", view: claimNotice("Sorry, something went wrong. Please try again, or use the claim's page on the Kudos site.", "Reject claim") });
    }
    if (payload.type === "view_submission" && (callback === REDEEM_MODAL_CALLBACK_ID || callback === REDEEM_CONFIRM_CALLBACK_ID)) {
      return slackJson({ response_action: "update", view: noticeModal("Redeem a reward", "Sorry, something went wrong. Please try again.") });
    }
    if (payload.type === "view_submission") {
      // On the message box, wherever it is now (message, or message_<n> after a template click).
      const blockId = readKudosModal(payload.view ?? {}).messageBlockId;
      return Response.json({ response_action: "errors", errors: { [blockId]: "Sorry, something went wrong. Please try again." } });
    }
    return new Response(null, { status: 200 });
  }
}
