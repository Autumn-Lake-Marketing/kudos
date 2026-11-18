import { getSlackDeps } from "@/lib/slack/deps";
import { handleSlashCommand } from "@/lib/slack/handlers";
import { readVerifiedSlackRequest } from "@/lib/slack/verify";

export const dynamic = "force-dynamic";

/** Slash command endpoint: /kudos, /kudos-balance, /kudos-prizes and /kudos-help (slack/manifest.yml). */
export async function POST(request: Request) {
  const verified = await readVerifiedSlackRequest(request);
  if (!verified.ok) return verified.response;
  try {
    return await handleSlashCommand(getSlackDeps(), new URLSearchParams(verified.rawBody));
  } catch (error) {
    console.error("slash command failed", error);
    return Response.json({ response_type: "ephemeral", text: "Sorry, something went wrong. Please try again." });
  }
}
