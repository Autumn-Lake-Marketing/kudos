import { slackJson } from "@/lib/slack/blockkit";
import { getSlackDeps } from "@/lib/slack/deps";
import { pointsFieldOptions, type BlockSuggestionPayload } from "@/lib/slack/options";
import { readVerifiedSlackRequest } from "@/lib/slack/verify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Slack's Options Load URL (Interactivity & Shortcuts → Select Menus; manifest
 * `settings.interactivity.message_menu_options_url`): the Give kudos form's one points field.
 * Signature and timestamp verified like every Slack request; read-only; nothing typed is logged.
 */
export async function POST(request: Request) {
  const verified = await readVerifiedSlackRequest(request);
  if (!verified.ok) return verified.response;

  let payload: BlockSuggestionPayload;
  try {
    payload = JSON.parse(new URLSearchParams(verified.rawBody).get("payload") ?? "");
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  try {
    return slackJson(await pointsFieldOptions(getSlackDeps().store, payload));
  } catch (error) {
    // The error's name only (never what was typed); the field still offers no points.
    console.error("points options failed", error instanceof Error ? error.name : typeof error);
    return slackJson({ options: [{ text: { type: "plain_text", text: "No points", emoji: true }, value: "0" }] });
  }
}
