import type { ExportDataset, ExportFormat } from "@/lib/domain/types";
import { DEFAULT_RANGE, parseRange, rangeSlug, rangeWeeks, type RangeId } from "@/lib/analytics/ranges";
import { parseSegmentRequest, type SegmentRequest } from "@/lib/analytics/segments";
import { addDays, parseIsoDate, startOfZonedDay, toIsoDate, zonedDate, type CalendarDate } from "@/lib/time/zoned";
import { DATASETS, isDataset, POINTS_DATASETS } from "./types";

/** What a report download asks for (`/admin/export/report?…`). */
export interface ReportRequest {
  range: RangeId | "all" | "custom";
  /** Local dates (KUDOS_TIMEZONE), inclusive; null for all time. */
  from: CalendarDate | null;
  to: CalendarDate | null;
  /** [start, end) instants; null = all time. */
  window: { start: Date; end: Date } | null;
  segment: SegmentRequest;
  datasets: ExportDataset[];
  format: ExportFormat;
}

type Params = URLSearchParams | Record<string, string | string[] | undefined>;

function all(params: Params, name: string): string[] {
  if (params instanceof URLSearchParams) return params.getAll(name);
  const v = params[name];
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}
const first = (params: Params, name: string) => (all(params, name)[0] ?? "").trim();

/**
 * Reads the report's query string: `range` (4w / 3m / 6m / 12m / all; default 3m) or `from` and
 * `to` (YYYY-MM-DD, both, local to KUDOS_TIMEZONE); `segment` or `groups`; `datasets` (comma-
 * separated or repeated; default all of them, except from the report form (`fromForm=1`), where
 * none ticked is refused; ledger and redemptions only while points are on);
 * `format` (csv or xlsx; default xlsx).
 */
export function parseReportRequest(params: Params, input: { now: Date; timeZone: string; pointsEnabled: boolean }): { ok: true; request: ReportRequest } | { ok: false; error: string } {
  const format = (first(params, "format") || "xlsx").toLowerCase();
  if (format !== "csv" && format !== "xlsx") return { ok: false, error: "Pick CSV or Excel (xlsx)." };

  const asked = all(params, "datasets")
    .flatMap((v) => v.split(","))
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  const unknown = asked.filter((d) => !isDataset(d));
  if (unknown.length > 0) return { ok: false, error: `Unknown dataset: ${unknown.slice(0, 3).join(", ").slice(0, 80)}.` };
  const offered = DATASETS.filter((d) => input.pointsEnabled || !POINTS_DATASETS.includes(d));
  if (!input.pointsEnabled && asked.some((d) => POINTS_DATASETS.includes(d as ExportDataset))) return { ok: false, error: "Points are turned off, so there's no points ledger or redemptions to export." };
  // The report form marks itself (`fromForm=1`): with every box unticked it sends no dataset at
  // all, which means "none", not "all" (an API call without `datasets` still gets all of them).
  if (asked.length === 0 && first(params, "fromForm") === "1") return { ok: false, error: "Pick at least one dataset." };
  const datasets = asked.length === 0 ? [...offered] : offered.filter((d) => asked.includes(d));

  const today = zonedDate(input.now, input.timeZone);
  const fromText = first(params, "from");
  const toText = first(params, "to");
  let range: ReportRequest["range"];
  let from: CalendarDate | null = null;
  let to: CalendarDate | null = null;
  let window: ReportRequest["window"] = null;
  if (fromText || toText) {
    const f = parseIsoDate(fromText);
    const t = parseIsoDate(toText);
    if (!f || !t) return { ok: false, error: "Give both dates as YYYY-MM-DD." };
    if (toIsoDate(f) > toIsoDate(t)) return { ok: false, error: "The start date is after the end date." };
    range = "custom";
    from = f;
    to = t;
    window = { start: startOfZonedDay(f, input.timeZone), end: startOfZonedDay(addDays(t, 1), input.timeZone) };
  } else if (first(params, "range").toLowerCase() === "all") {
    range = "all";
  } else {
    const id = first(params, "range") ? parseRange({ range: first(params, "range") }) : DEFAULT_RANGE;
    if (!id) return { ok: false, error: "Unknown range." };
    const weeks = rangeWeeks(id, input.now, input.timeZone);
    range = id;
    from = weeks[0]!.startDate;
    to = today;
    window = { start: weeks[0]!.start, end: weeks.at(-1)!.end };
  }

  return { ok: true, request: { range, from, to, window, segment: parseSegmentRequest({ segment: first(params, "segment"), groups: first(params, "groups") }), datasets, format } };
}

/** `kudos-report-last-3-months-2026-12-01.xlsx` (a .zip for several CSVs). */
export function reportFilename(request: Pick<ReportRequest, "range" | "format" | "datasets">, today: CalendarDate): string {
  const slug = request.range === "all" ? "all-time" : request.range === "custom" ? "custom" : rangeSlug(request.range);
  const ext = request.format === "xlsx" ? "xlsx" : request.datasets.length === 1 ? "csv" : "zip";
  return `kudos-report-${slug}-${toIsoDate(today)}.${ext}`;
}
