import { redemptionsToCsv } from "@/lib/analytics/points-export";
import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

/** CSV export of all redemptions with shipping details (admins only; never gift-card codes). */
export async function GET() {
  try {
    await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }
  const timeZone = appTimezone();
  const store = await getUserStore();
  const [redemptions, people, settings] = await Promise.all([store.listRedemptions(), store.listPeople(), store.getSettings()]);
  return new Response(redemptionsToCsv(redemptions, people, settings.dollarsPerPoint, timeZone), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="kudos-redemptions-${toIsoDate(zonedDate(new Date(), timeZone))}.csv"`,
      "cache-control": "no-store",
    },
  });
}
