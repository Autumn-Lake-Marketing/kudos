import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { getPointsWriter } from "@/lib/data";
import { fetchProductPage } from "@/lib/premium/fetch-page";
import { runPriceCheck } from "@/lib/premium/price-check";

export const dynamic = "force-dynamic";
/** The run starts no page after 40 s, and one page takes at most 8 s. */
export const maxDuration = 60;

/**
 * Vercel Cron, daily (see vercel.json): the price and shipping check of the premium gifts' buy links
 * (runPriceCheck()). It only records what it saw and queues reviews for an admin; points and prices
 * never change here. CRON_SECRET guarded; service role. No AI and no other service: plain page reads.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  try {
    const result = await runPriceCheck({ store: await getPointsWriter(), fetchPage: fetchProductPage }, { now: new Date() });
    // Gift ids and error words only.
    if (result.errors.length) console.error("price check: some gifts couldn't be recorded", result.errors);
    return Response.json(result);
  } catch (error) {
    console.error("price check failed", error instanceof Error ? error.name : typeof error);
    return Response.json({ status: "error", detail: "The price check failed; see logs." }, { status: 500 });
  }
}
