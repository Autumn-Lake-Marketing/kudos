import { readVerifiedSlackRequest } from "@/lib/slack/verify";

export const dynamic = "force-dynamic";

/** Slack Events API: URL verification + user events (team_join, user_change). */
export async function POST(request: Request) {
  const verified = await readVerifiedSlackRequest(request);
  if (!verified.ok) return verified.response;

  let body: { type?: string; challenge?: string };
  try {
    body = JSON.parse(verified.rawBody);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  if (body.type === "url_verification") {
    return Response.json({ challenge: body.challenge });
  }
  return new Response(null, { status: 200 });
}
