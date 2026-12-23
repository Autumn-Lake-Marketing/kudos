import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getNotificationSlack, getPointsWriter } from "@/lib/data";
import { mailerFromEnv } from "@/lib/email/mailer";
import { reminderHours, runRequestReminders } from "@/lib/redemptions/reminders";

export const dynamic = "force-dynamic";
// A few reminders a run; anything a cut-off run leaves is sent by the next hour's.
export const maxDuration = 60;

/**
 * Vercel Cron, hourly (see vercel.json): one reminder for each reward request that has needed
 * action for KUDOS_REQUEST_REMINDER_HOURS (default 24) in the same stage, to everyone who handles
 * requests (Slack DM, and email when it's set up), once per request and stage; never on a Friday
 * or Saturday in KUDOS_TIMEZONE. CRON_SECRET guarded. Reads and writes with the service role.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  try {
    const result = await runRequestReminders(
      { store: await getPointsWriter(), slack: getNotificationSlack(), mailer: mailerFromEnv() },
      { now: new Date(), timeZone: appTimezone(), hours: reminderHours() },
    );
    // Request ids and error names only.
    if (result.errors.length) console.error("request reminders: some didn't go out", result.errors);
    return Response.json(result);
  } catch (error) {
    console.error("request reminders failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "Request reminders failed; see logs." }, { status: 500 });
  }
}
