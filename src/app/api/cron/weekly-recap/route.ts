import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { runWeeklyRecap } from "@/lib/recap/run";
import { getSlackDeps } from "@/lib/slack/deps";

export const dynamic = "force-dynamic";

/** Vercel Cron: weekly recognition recap (see vercel.json). */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  try {
    return Response.json(await runWeeklyRecap(getSlackDeps(), { now: new Date(), timeZone: appTimezone() }));
  } catch (error) {
    console.error("weekly recap failed", error);
    return Response.json({ status: "error", detail: "Weekly recap failed; see logs." }, { status: 500 });
  }
}
