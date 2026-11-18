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
/** Every slash command in slack/manifest.yml, all answered by /api/slack/commands. */
export const SLASH_COMMANDS: readonly string[] = [SLASH_COMMAND, BALANCE_COMMAND, PRIZES_COMMAND, HELP_COMMAND];
export const MESSAGE_SHORTCUT_CALLBACK_ID = "give_kudos_message";
export const KUDOS_MODAL_CALLBACK_ID = "kudos_modal";
