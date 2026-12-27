/** Identifiers shared between slack/manifest.yml and the handlers (a test keeps them in sync). */
export const SLASH_COMMAND = "/kudos";
/**
 * The other slash commands. Slack's autocomplete shows one row per registered command (the same
 * for everyone), so typing `/ku` lists all of these; `/kudos balance`, `/kudos prizes` and
 * `/kudos help` keep working too.
 */
export const BALANCE_COMMAND = "/kudos-balance";
export const PRIZES_COMMAND = "/kudos-prizes";
export const HELP_COMMAND = "/kudos-help";
export const MESSAGE_SHORTCUT_CALLBACK_ID = "give_kudos_message";
export const KUDOS_MODAL_CALLBACK_ID = "kudos_modal";

/** Buttons on the admins' request DMs and the requester's DMs (block_actions, value = redemption id). */
export const APPROVE_ACTION_ID = "kudos_redemption_approve";
export const DECLINE_ACTION_ID = "kudos_redemption_decline";
export const MARK_REDEEMED_ACTION_ID = "kudos_redemption_mark_redeemed";
export const CANCEL_ACTION_ID = "kudos_redemption_cancel";
/** "Redeem" on /kudos-prizes and "Redeem another reward" (value = a prize id; no value = nothing picked). */
export const REDEEM_OPEN_ACTION_ID = "kudos_redeem_open";
/** The Slack redeem modal: pick a prize and its options, then confirm. */
export const REDEEM_MODAL_CALLBACK_ID = "kudos_redeem_modal";
export const REDEEM_CONFIRM_CALLBACK_ID = "kudos_redeem_confirm";
/** A direct gift's "Confirm shipping address" button (value = the direct gift id) and its modal. */
export const DIRECT_GIFT_ADDRESS_ACTION_ID = "kudos_direct_gift_address";
export const DIRECT_GIFT_ADDRESS_CALLBACK_ID = "kudos_direct_gift_address_modal";
/** Its second step: the reviewed address, confirmed. */
export const DIRECT_GIFT_REVIEW_CALLBACK_ID = "kudos_direct_gift_address_review";
/** "Give Kudos" (on a posted kudos card and the App Home): opens the give form. */
export const GIVE_KUDOS_ACTION_ID = "kudos_give_open";
/** The App Home tab's buttons: a shout-out to the whole team, help, and the URL buttons (acked only). */
export const GIVE_ALL_ACTION_ID = "kudos_give_all_open";
export const GIVE_ALL_CALLBACK_ID = "kudos_give_all_modal";
export const HOME_HELP_ACTION_ID = "kudos_home_help";
export const HOME_LINK_ACTION_ID = "kudos_home_link";
/** A survey's "Start survey" button (DM, reminder, channel post, App Home; value = the round id) and its modal. */
export const SURVEY_START_ACTION_ID = "kudos_survey_start";
export const SURVEY_MODAL_CALLBACK_ID = "kudos_survey_modal";
/** "Give an award" (the App Home, for givers and admins) and the award modal. */
export const GIVE_AWARD_ACTION_ID = "kudos_award_open";
export const AWARD_MODAL_CALLBACK_ID = "kudos_award_modal";
/** "Submit a claim" (a challenge's announcement and the App Home; value = the challenge id) and the claim modal. */
export const CHALLENGE_CLAIM_ACTION_ID = "kudos_challenge_claim";
export const CHALLENGE_CLAIM_CALLBACK_ID = "kudos_challenge_claim_modal";
/** Approve / Reject on the admins' claim DMs (value = the claim id); Reject opens a modal for the reason. */
export const CLAIM_APPROVE_ACTION_ID = "kudos_claim_approve";
export const CLAIM_REJECT_ACTION_ID = "kudos_claim_reject";
export const CLAIM_REJECT_CALLBACK_ID = "kudos_claim_reject_modal";
/** The App Home's Celebrations switches (value = "on" or "off": what to change it to). */
export const CELEBRATION_BIRTHDAY_ACTION_ID = "kudos_celebration_birthday";
export const CELEBRATION_ANNIVERSARY_ACTION_ID = "kudos_celebration_anniversary";
/** Approve / Reject / Mark spam on the moderators' QR note DMs (value = the note's id). */
export const QR_APPROVE_ACTION_ID = "kudos_qr_approve";
export const QR_REJECT_ACTION_ID = "kudos_qr_reject";
export const QR_SPAM_ACTION_ID = "kudos_qr_spam";
