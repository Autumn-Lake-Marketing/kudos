import { readVerifiedSlackRequest } from "@/lib/slack/verify";

export const dynamic = "force-dynamic";

/** Slash command endpoint (/kudos). */
export async function POST(request: Request) {
  const verified = await readVerifiedSlackRequest(request);
  if (!verified.ok) return verified.response;
  return Response.json({ response_type: "ephemeral", text: "Kudos is getting ready. Try again soon!" });
}
