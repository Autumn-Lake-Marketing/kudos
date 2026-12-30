import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getSlackDeps } from "@/lib/slack/deps";
import { runSurveys } from "@/lib/surveys/deliver";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Vercel Cron, daily (see vercel.json): open due survey rounds (custom, pulse, onboarding Day 7 /
 * 30 / 60 / 90), DM each new invitee a "Start survey" button, send the one reminder the day before
 * a round closes, and close rounds whose time is up. Only with the CRON_SECRET bearer token. Once
 * per local day (its own run marker, given back if the run fails); nothing while surveys are off.
 * Errors are logged with ids only.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  let result: Awaited<ReturnType<typeof runSurveys>>;
  try {
    result = await runSurveys(getSlackDeps(), { now: new Date(), timeZone: appTimezone() });
  } catch (error) {
    console.error("surveys cron failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "The surveys run failed; see logs." }, { status: 500 });
  }
  if (result.errors.length > 0) console.error("surveys cron errors", result.errors);
  return Response.json(result);
}
