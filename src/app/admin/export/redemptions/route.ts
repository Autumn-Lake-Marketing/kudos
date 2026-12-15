import { redemptionsToCsv } from "@/lib/analytics/points-export";
import { assertFulfilment, NotAdminError } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getPointsWriter, getUserStore } from "@/lib/data";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

/**
 * CSV export of all redemptions with shipping details (admins and rewards managers; never gift-card
 * codes, streets, postal codes or phones). The point value comes from the settings row, read with
 * the service role after the check (rewards managers can't read settings themselves).
 */
export async function GET() {
  try {
    await assertFulfilment();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }
  const timeZone = appTimezone();
  const store = await getUserStore();
  const [redemptions, people, settings] = await Promise.all([store.listRedemptions(), store.listPeople(), (await getPointsWriter()).getSettings()]);
  return new Response(redemptionsToCsv(redemptions, people, settings.dollarsPerPoint, timeZone), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="kudos-redemptions-${toIsoDate(zonedDate(new Date(), timeZone))}.csv"`,
      "cache-control": "no-store",
    },
  });
}
