import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getPointsWriter } from "@/lib/data";
import { providerEnv } from "@/lib/fulfillment/registry";
import { syncTremendousCatalog } from "@/lib/fulfillment/tremendous/sync";

export const dynamic = "force-dynamic";
/** The sync stops starting saves at 45 s (SYNC_BUDGET_MS); the next run carries on. */
export const maxDuration = 60;

/**
 * Vercel Cron, daily (see vercel.json): the Tremendous gift card catalog sync, the same as Admin >
 * Rewards → "Sync all gift cards". Only with the CRON_SECRET bearer token (like the other cron
 * routes). Tremendous off or not set up: nothing is fetched or written, and the answer says why.
 * A Tremendous error writes nothing either (502, so the run shows as failed in Vercel).
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  let result: Awaited<ReturnType<typeof syncTremendousCatalog>>;
  try {
    result = await syncTremendousCatalog(providerEnv(), await getPointsWriter());
  } catch (error) {
    console.error("tremendous catalog sync failed", error instanceof Error ? error.message : typeof error);
    return Response.json({ status: "error", detail: "The gift card sync failed; see logs." }, { status: 500 });
  }
  if (!result.ok) {
    const status = result.state === "error" || result.state === "empty" ? 502 : 200;
    return Response.json({ status: result.state, detail: result.message }, { status });
  }
  if (result.errors.length > 0) console.error("tremendous catalog sync errors", result.errors);
  return Response.json({ status: "synced", counts: result.counts, detail: result.message });
}
