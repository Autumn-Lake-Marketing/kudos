import { runDailyCelebrations } from "@/lib/celebrations/run";
import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getSlackDeps } from "@/lib/slack/deps";

export const dynamic = "force-dynamic";

/** Vercel Cron: daily birthdays and work anniversaries (see vercel.json). */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  try {
    return Response.json(await runDailyCelebrations(getSlackDeps(), { now: new Date(), timeZone: appTimezone() }));
  } catch (error) {
    console.error("celebrations failed", error);
    return Response.json({ status: "error", detail: "Celebrations failed; see logs." }, { status: 500 });
  }
}
