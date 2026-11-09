import { readVerifiedSlackRequest } from "@/lib/slack/verify";

export const dynamic = "force-dynamic";

/** Interactivity endpoint: message shortcut, modal submissions. */
export async function POST(request: Request) {
  const verified = await readVerifiedSlackRequest(request);
  if (!verified.ok) return verified.response;
  return new Response(null, { status: 200 });
}
