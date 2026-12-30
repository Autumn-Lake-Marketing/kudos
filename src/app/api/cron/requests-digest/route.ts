import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getPointsWriter } from "@/lib/data";
import { mailerFromEnv } from "@/lib/email/mailer";
import { runRequestsDigest } from "@/lib/redemptions/digest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Vercel Cron, Monday mornings (see vercel.json): the weekly requests digest by email, to everyone
 * who handles requests and left it on, once a week (runRequestsDigest()). CRON_SECRET guarded; reads
 * and claims the week with the service role. Email not set up: nothing is sent, and it says so.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  try {
    const result = await runRequestsDigest({ store: await getPointsWriter(), mailer: mailerFromEnv() }, { now: new Date(), timeZone: appTimezone() });
    // Person ids and error words only.
    if (result.errors.length) console.error("requests digest: some didn't go out", result.errors);
    // Nobody could be emailed: the week was given back, and the run shows as failed in Vercel.
    return Response.json(result, { status: result.status === "failed" ? 502 : 200 });
  } catch (error) {
    console.error("requests digest failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "The requests digest failed; see logs." }, { status: 500 });
  }
}
