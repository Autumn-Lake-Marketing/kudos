import { lastWeeks } from "@/lib/analytics/analytics";
import { kudosToCsv } from "@/lib/analytics/export";
import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

/** CSV export of kudos (admins only). `?weeks=N` limits it to the last N weeks. */
export async function GET(request: Request) {
  try {
    await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }

  const timeZone = appTimezone();
  const weeks = Number(new URL(request.url).searchParams.get("weeks"));
  const from = Number.isInteger(weeks) && weeks > 0 && weeks <= 520 ? lastWeeks(new Date(), timeZone, weeks)[0]!.start : undefined;

  const store = await getUserStore();
  const [kudos, people, values] = await Promise.all([
    store.listKudos({ from }),
    store.listPeople(),
    store.listValues({ includeInactive: true }),
  ]);
  const today = toIsoDate(zonedDate(new Date(), timeZone));
  return new Response(kudosToCsv(kudos, people, values, timeZone), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="kudos-${from ? `last-${weeks}-weeks-` : ""}${today}.csv"`,
      "cache-control": "no-store",
    },
  });
}
