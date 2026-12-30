import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { runQrRecognition } from "@/lib/qr/cron";
import { getSlackDeps } from "@/lib/slack/deps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Vercel Cron, daily (see vercel.json): delete QR rate limit counters older than 2 days, DM the
 * moderators about waiting QR notes nobody was told about, and post approved visitor notes whose
 * kudos channel post failed (at most 20 a run, oldest approval first, the card only). Only with the CRON_SECRET bearer
 * token. Once per local day (its own run marker, given back if the run fails). Errors are logged
 * with ids only.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  let result: Awaited<ReturnType<typeof runQrRecognition>>;
  try {
    result = await runQrRecognition(getSlackDeps(), { now: new Date(), timeZone: appTimezone() });
  } catch (error) {
    console.error("QR cron failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "The QR run failed; see logs." }, { status: 500 });
  }
  if (result.errors.length > 0) console.error("QR cron errors", result.errors);
  return Response.json(result);
}
