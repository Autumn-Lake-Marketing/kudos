import { RANGES } from "@/lib/analytics/ranges";
import { DATASET_LABELS, DATASETS, POINTS_DATASETS } from "@/lib/analytics/report/types";
import type { ResolvedSegment } from "@/lib/analytics/segments";
import type { AnalyticsSegment, ExportLogEntry, KudosGroup } from "@/lib/domain/types";
import { appTimezone } from "@/lib/config";
import { formatDateTime } from "@/lib/format";

/**
 * Admin > Analytics "Download report": a plain GET form to /admin/export/report with the page's
 * range and segment (or dates), the datasets and the format. Admins only.
 */
export function ReportCard({ range, segment, pointsEnabled }: { range: string; segment: ResolvedSegment; pointsEnabled: boolean }) {
  const datasets = DATASETS.filter((d) => pointsEnabled || !POINTS_DATASETS.includes(d));
  return (
    <section className="card" id="report">
      <h2>Download report</h2>
      <p className="muted small">
        The raw data behind these numbers, for <strong>{segment.label}</strong>, as an Excel workbook (a sheet per dataset) or CSV (a zip for
        several). Never in it: gift card codes or reward links, street addresses, postal codes or phone numbers, challenge evidence, visitors&apos;
        emails, or birth years (birthdays are month and day, only for people whose birthday post is on). Anonymous surveys appear only as totals
        for rounds that are closed with enough responses, and a segment never applies to them. Each download is recorded below.
      </p>
      <form method="get" action="/admin/export/report" className="settings-form report-form">
        <input type="hidden" name="range" value={range} />
        <input type="hidden" name="fromForm" value="1" />
        {segment.request.kind === "segment" ? <input type="hidden" name="segment" value={segment.request.segmentId} /> : null}
        {segment.request.kind === "groups" ? <input type="hidden" name="groups" value={segment.groupIds.join(",")} /> : null}
        <fieldset className="check-list">
          <legend>Datasets</legend>
          {datasets.map((d) => (
            <label key={d} className="check">
              <input type="checkbox" name="datasets" value={d} defaultChecked /> {DATASET_LABELS[d]}
            </label>
          ))}
        </fieldset>
        <div className="inline-form">
          <label className="field">
            <span>From (optional)</span>
            <input type="date" name="from" />
          </label>
          <label className="field">
            <span>To (optional)</span>
            <input type="date" name="to" />
          </label>
        </div>
        <p className="muted small">Leave the dates empty to use the range above.</p>
        <fieldset className="check-list">
          <legend>Format</legend>
          <label className="check">
            <input type="radio" name="format" value="xlsx" defaultChecked /> Excel workbook (.xlsx)
          </label>
          <label className="check">
            <input type="radio" name="format" value="csv" /> CSV
          </label>
        </fieldset>
        <div className="form-actions">
          <button type="submit" className="button primary">
            Download report
          </button>
        </div>
      </form>
    </section>
  );
}

/** The last exports (who, when, what, which filters, how many rows); never their data. */
export function ExportLog({ entries, segments, groups }: { entries: readonly ExportLogEntry[]; segments: readonly AnalyticsSegment[]; groups: readonly KudosGroup[] }) {
  const segmentName = new Map(segments.map((s) => [s.id, s.name]));
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const filters = (e: ExportLogEntry) => {
    const parts: string[] = [];
    const dates = e.filters.from && e.filters.to ? `${e.filters.from} to ${e.filters.to}` : null;
    const named = RANGES.find((r) => r.id === e.filters.range);
    if (e.filters.range === "all") parts.push("All time");
    else if (named) parts.push(dates ? `${named.label} (${dates})` : named.label);
    else if (dates) parts.push(dates);
    if (e.filters.segment) parts.push(`segment: ${segmentName.get(e.filters.segment) ?? "(deleted)"}`);
    if (e.filters.groups?.length) parts.push(`groups: ${e.filters.groups.map((g) => groupName.get(g) ?? "(deleted)").join(", ")}`);
    return parts.join(" · ") || "Everyone";
  };
  return (
    <section className="card" id="exports">
      <h2>Recent exports</h2>
      {entries.length === 0 ? (
        <p className="muted empty">No reports downloaded yet.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Datasets</th>
                <th>Format</th>
                <th>Filters</th>
                <th className="num">Rows</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td>{formatDateTime(e.createdAt, appTimezone())}</td>
                  <td>{e.adminEmail}</td>
                  <td>{e.datasets.map((d) => DATASET_LABELS[d] ?? d).join(", ")}</td>
                  <td>{e.format === "xlsx" ? "Excel" : "CSV"}</td>
                  <td>{filters(e)}</td>
                  <td className="num">{e.rowCount.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
