import { getSlackDeps } from "@/lib/slack/deps";
import { handleInteraction } from "@/lib/slack/handlers";
import { readVerifiedSlackRequest } from "@/lib/slack/verify";

export const dynamic = "force-dynamic";

/** Interactivity endpoint: message shortcut and modal submissions. */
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
      return Response.json({ response_action: "errors", errors: { message: "Sorry, something went wrong. Please try again." } });
    }
    return new Response(null, { status: 200 });
  }
}
