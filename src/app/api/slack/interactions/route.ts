import { getSlackDeps } from "@/lib/slack/deps";
import { handleInteraction } from "@/lib/slack/handlers";
import { readVerifiedSlackRequest } from "@/lib/slack/verify";
import { readKudosModal } from "@/lib/slack/views";

export const dynamic = "force-dynamic";

/** Interactivity endpoint: message shortcut, template buttons in the form, and modal submissions. */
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
    console.error("interaction failed", error);
    if (payload.type === "view_submission") {
      // On the message box, wherever it is now (message, or message_<n> after a template click).
      const blockId = readKudosModal(payload.view ?? {}).messageBlockId;
      return Response.json({ response_action: "errors", errors: { [blockId]: "Sorry, something went wrong. Please try again." } });
    }
    return new Response(null, { status: 200 });
  }
}
