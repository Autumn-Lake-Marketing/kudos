import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { spendReport, spendReportCsv } from "@/lib/premium/spend-report";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

/** CSV of the spend report (admins only; no addresses, no gift card codes). */
export async function GET() {
  try {
    await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }
  const timeZone = appTimezone();
  const store = await getUserStore();
  const [orders, redemptions, directGifts, people, sourcing, settings] = await Promise.all([
    store.listGiftOrders(),
    store.listRedemptions({ statuses: ["ordered", "shipped", "delivered"] }),
    store.listDirectGifts(),
    store.listPeople(),
    store.listPrizeSourcing(),
    store.getSettings(),
  ]);
  const report = spendReport({ orders, redemptions, directGifts, people, sourcing, dollarsPerPoint: settings.dollarsPerPoint, timeZone });
  return new Response(spendReportCsv(report, timeZone), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="kudos-spend-${toIsoDate(zonedDate(new Date(), timeZone))}.csv"`,
      "cache-control": "no-store",
    },
  });
}
