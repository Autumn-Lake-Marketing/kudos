import { ledgerToCsv } from "@/lib/analytics/points-export";
import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

/** CSV export of the whole points ledger (admins only). */
export async function GET() {
  try {
    await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }
  const timeZone = appTimezone();
  const store = await getUserStore();
  const [ledger, people] = await Promise.all([store.listLedger(), store.listPeople()]);
  return new Response(ledgerToCsv(ledger, people, timeZone), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="kudos-points-ledger-${toIsoDate(zonedDate(new Date(), timeZone))}.csv"`,
      "cache-control": "no-store",
    },
  });
}
