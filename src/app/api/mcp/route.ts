import { handleMcpPost, methodNotAllowed } from "@/lib/coach/mcp";
import { appTimezone, siteUrl } from "@/lib/config";
import { getCoachStore } from "@/lib/data";
import { publicGifEnv } from "@/lib/gifs/hosts";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** The site's origin (scheme + host), for the Origin check; null when NEXT_PUBLIC_SITE_URL isn't set. */
function siteOrigin(): string | null {
  const url = siteUrl();
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * The Kudos MCP server for the Kudos Coach bot (MCP Streamable HTTP, JSON answers only). The bot
 * sends "Authorization: Bearer <token>" (a token an admin made in Admin > Settings > Kudos Coach);
 * the service-role store is used only after that check (src/lib/coach/mcp.ts). Read tools and
 * draft tools only: nothing here posts to Slack or moves points.
 */
export async function POST(request: Request) {
  return handleMcpPost(request, { store: getCoachStore(), now: () => new Date(), timeZone: appTimezone(), env: publicGifEnv(), siteOrigin: siteOrigin() });
}

/** No server-sent event stream is offered. */
export function GET() {
  return methodNotAllowed();
}

/** No sessions to end. */
export function DELETE() {
  return methodNotAllowed();
}
