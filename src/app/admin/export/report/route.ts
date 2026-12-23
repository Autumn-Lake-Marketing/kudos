import { buildReport } from "@/lib/analytics/report/datasets";
import { parseReportRequest, reportFilename } from "@/lib/analytics/report/params";
import { checkSheetSizes, ReportTooBigError, rowCount } from "@/lib/analytics/report/types";
import { sheetCsvStream, workbook, zipCsv } from "@/lib/analytics/report/write";
import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { getOwnerEmails } from "@/lib/auth/owners";
import { appTimezone } from "@/lib/config";
import { getPointsWriter, getUserStore } from "@/lib/data";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

export const dynamic = "force-dynamic";
// Up to 8 sheets of up to 100,000 rows, built in memory (like the daily jobs' limit).
export const maxDuration = 60;

const plain = (text: string, status: number) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/**
 * The Admin > Analytics report (admins only; 403 otherwise): raw data for a range (or dates) and a
 * segment, as one CSV, a zip of CSVs or an Excel workbook (src/lib/analytics/report). Read with the
 * admin's own session; anonymous surveys only as unlocked totals. Every download writes one
 * kudos_export_log row first (who, when, datasets, format, filters, rows; never the data): if that
 * can't be written, nothing is sent.
 */
export async function GET(request: Request) {
  let admin;
  try {
    admin = await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }
  const timeZone = appTimezone();
  const now = new Date();
  const store = await getUserStore();
  const settings = await store.getSettings();
  const parsed = parseReportRequest(new URL(request.url).searchParams, { now, timeZone, pointsEnabled: settings.pointsEnabled });
  if (!parsed.ok) return plain(parsed.error, 400);
  const req = parsed.request;
  if (req.datasets.length === 0) return plain("Pick at least one dataset.", 400);

  let built: Awaited<ReturnType<typeof buildReport>>;
  try {
    built = await buildReport({ store, settings, timeZone, owners: await getOwnerEmails() }, req);
  } catch (error) {
    console.error("report failed", error instanceof Error ? error.name : typeof error);
    return plain("Sorry, the report couldn't be built. Please try again.", 500);
  }
  if (built.segment.missing && built.segment.members === null) return plain("That segment or those groups don't exist anymore. Pick another and try again.", 400);
  try {
    checkSheetSizes(built.sheets);
  } catch (error) {
    if (error instanceof ReportTooBigError) return plain(error.message, 413);
    throw error;
  }

  try {
    const me = await store.getPersonByEmail(admin.email).catch(() => null);
    await (await getPointsWriter()).logExport({
      adminId: me?.id ?? null,
      adminEmail: admin.email,
      datasets: req.datasets,
      format: req.format,
      range: req.range,
      from: req.from ? toIsoDate(req.from) : null,
      to: req.to ? toIsoDate(req.to) : null,
      segmentId: req.segment.kind === "segment" ? req.segment.segmentId : null,
      groupIds: req.segment.kind === "groups" ? built.segment.groupIds : [],
      rowCount: rowCount(built.sheets),
    });
  } catch (error) {
    console.error("export log failed", error instanceof Error ? error.name : typeof error);
    return plain("The download couldn't be recorded in the export log, so nothing was downloaded. Please try again.", 500);
  }

  const filename = reportFilename(req, zonedDate(now, timeZone));
  const headers = (contentType: string) => ({ "content-type": contentType, "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" });
  if (req.format === "xlsx") {
    const body = await workbook(built.sheets);
    return new Response(body as BodyInit, { headers: headers("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") });
  }
  if (built.sheets.length === 1) {
    const [sheet] = built.sheets;
    return new Response(sheetCsvStream(sheet!), { headers: headers("text/csv; charset=utf-8") });
  }
  return new Response(zipCsv(built.sheets) as BodyInit, { headers: headers("application/zip") });
}
