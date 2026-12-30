import { runScheduledAnnouncements } from "@/lib/coach/scheduled";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getCoachStore, getNotificationSlack } from "@/lib/data";

export const dynamic = "force-dynamic";
// At most 10 posts a run, nothing new claimed after 40 s; the rest go 5 minutes later.
export const maxDuration = 60;

/**
 * Vercel Cron, every 5 minutes (see vercel.json): posts the Coach announcements admins scheduled
 * (Admin > Recognition > Coach drafts → Schedule for later), once each, when their time has come,
 * through the same code as Post now (src/lib/coach/scheduled.ts). CRON_SECRET guarded. Reads and
 * writes with the service role. Logs draft ids and error names only.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  try {
    const result = await runScheduledAnnouncements({ store: getCoachStore(), slack: getNotificationSlack() });
    if (result.failed.length || result.held.length) console.error("scheduled coach posts: not all went out", { failed: result.failed, held: result.held });
    return Response.json(result);
  } catch (error) {
    console.error("scheduled coach posts failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "Scheduled Coach posts failed; see logs." }, { status: 500 });
  }
}
