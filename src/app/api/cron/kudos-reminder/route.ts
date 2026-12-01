import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { runKudosReminder } from "@/lib/reminders/run";
import { getSlackDeps } from "@/lib/slack/deps";

export const dynamic = "force-dynamic";
// The DMs go a few at a time; anything a cut-off run leaves is sent by a later run (like the other daily jobs' limit).
export const maxDuration = 60;

/**
 * Vercel Cron: the weekly recognition reminder (see vercel.json). It runs every day and posts only
 * on the configured weekday in KUDOS_TIMEZONE, once per week (the week's marker is claimed first
 * and given back if posting fails), then the optional DMs to teammates who gave no kudos this week.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  try {
    const result = await runKudosReminder(getSlackDeps(), { now: new Date(), timeZone: appTimezone() });
    // DMs that failed (person ids and error names only); the post itself went out.
    if (result.errors?.length) console.error("weekly reminder DMs failed", result.errors);
    return Response.json(result);
  } catch (error) {
    console.error("weekly reminder failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "Weekly reminder failed; see logs." }, { status: 500 });
  }
}
