import { getSlackDeps } from "@/lib/slack/deps";
import { handleEvent } from "@/lib/slack/handlers";
import { readVerifiedSlackRequest } from "@/lib/slack/verify";

export const dynamic = "force-dynamic";

/** Slack Events API: URL verification, user events (team_join, user_change) and app_home_opened (the Home tab). */
export async function POST(request: Request) {
  const verified = await readVerifiedSlackRequest(request);
  if (!verified.ok) return verified.response;

  let body: Parameters<typeof handleEvent>[1] & { challenge?: string };
  try {
    body = JSON.parse(verified.rawBody);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  if (body.type === "url_verification") {
    return Response.json({ challenge: body.challenge });
  }
  try {
    await handleEvent(getSlackDeps(), body);
  } catch (error) {
    console.error("event failed", error);
  }
  // Always 200 so Slack doesn't retry; user sync is idempotent and re-runnable from admin.
  return new Response(null, { status: 200 });
}
