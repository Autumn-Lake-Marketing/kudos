import { appTimezone } from "@/lib/config";
import { runChallenges } from "@/lib/challenges/cron";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getSlackDeps } from "@/lib/slack/deps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Vercel Cron, daily (see vercel.json): end the challenges whose end date has passed and redraw
 * their announcements (and those of challenges ended or archived in the last week); post any
 * announcement that didn't go out; DM the reviewers about waiting claims nobody was told about.
 * Only with the CRON_SECRET bearer token. Once per local day (its own run marker, given back if the run fails). Errors are logged
 * with ids only.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  let result: Awaited<ReturnType<typeof runChallenges>>;
  try {
    result = await runChallenges(getSlackDeps(), { now: new Date(), timeZone: appTimezone() });
  } catch (error) {
    console.error("challenges cron failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "The challenges run failed; see logs." }, { status: 500 });
  }
  if (result.errors.length > 0) console.error("challenges cron errors", result.errors);
  return Response.json(result);
}
