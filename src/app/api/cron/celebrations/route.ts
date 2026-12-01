import { runDailyCelebrations } from "@/lib/celebrations/run";
import { appTimezone } from "@/lib/config";
import { isAuthorizedCronRequest, unauthorizedCron } from "@/lib/cron/auth";
import { checkLowBalance } from "@/lib/redemptions/balance";
import { getSlackDeps } from "@/lib/slack/deps";

export const dynamic = "force-dynamic";
// Like the other daily jobs: the post, its record, the rewards and the DMs fit well inside it.
export const maxDuration = 60;

/**
 * Vercel Cron: daily birthdays and work anniversaries (see vercel.json; with their optional DMs and
 * celebration points), then the Tremendous
 * low balance check (one DM to admins per drop below the threshold; nothing while Tremendous is
 * off or no threshold is set). A failed balance check never fails the celebrations.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return unauthorizedCron();
  const deps = getSlackDeps();
  let result: Awaited<ReturnType<typeof runDailyCelebrations>>;
  try {
    result = await runDailyCelebrations(deps, { now: new Date(), timeZone: appTimezone() });
    // Rewards and DMs that failed (person ids and error names only); the post itself went out.
    if (result.errors?.length) console.error("celebration rewards or DMs failed", result.errors);
  } catch (error) {
    console.error("celebrations failed", error);
    return Response.json({ status: "error", detail: "Celebrations failed; see logs." }, { status: 500 });
  }
  let lowBalance: string;
  try {
    const checked = await checkLowBalance(deps);
    if (checked.errors.length > 0) console.error("low balance alert errors", checked.errors);
    lowBalance = checked.check;
  } catch (error) {
    console.error("low balance check failed", error instanceof Error ? error.name : typeof error);
    lowBalance = "error";
  }
  return Response.json({ ...result, lowBalance });
}
