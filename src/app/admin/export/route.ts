import { kudosToCsv } from "@/lib/analytics/export";
import { kudosCsvFilename, parseRange, rangeWeeks } from "@/lib/analytics/ranges";
import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { zonedDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";

/**
 * CSV export of kudos (admins only). `?range=6m` limits it to an Analytics range (old `?weeks=N`
 * links map to the nearest one that covers them); without either it's everything.
 */
export async function GET(request: Request) {
  try {
    await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }

  const timeZone = appTimezone();
  const query = new URL(request.url).searchParams;
  const range = parseRange({ range: query.get("range"), weeks: query.get("weeks") });
  const now = new Date();
  const from = range ? rangeWeeks(range, now, timeZone)[0]!.start : undefined;

  const store = await getUserStore();
  const [kudos, people, templates] = await Promise.all([
    store.listKudos({ from }),
    store.listPeople(),
    store.listTemplates({ includeInactive: true }),
  ]);
  return new Response(kudosToCsv(kudos, people, templates, timeZone), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${kudosCsvFilename(range, zonedDate(now, timeZone))}"`,
      "cache-control": "no-store",
    },
  });
}
