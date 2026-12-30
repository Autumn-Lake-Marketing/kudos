import type { ExportDataset } from "@/lib/domain/types";

/**
 * The Admin > Analytics report: raw data as CSV (one file per dataset, a zip for several) or one
 * Excel workbook (a sheet per dataset). Admins only. Never in it: gift-card codes or reward links,
 * street addresses, postal codes or phone numbers, challenge evidence (files or links), a
 * visitor's email, a QR client hash, a birth year, or anything row-level from an anonymous survey.
 */

/** A cell: text (formula-neutralized when written), a number, or nothing. */
export type Cell = string | number | null;

export interface Sheet {
  dataset: ExportDataset;
  /** The sheet's name in the workbook (≤ 31 characters). */
  name: string;
  columns: string[];
  rows: Cell[][];
  /** Columns holding YYYY-MM-DD local dates (KUDOS_TIMEZONE): real dates in the workbook. */
  dateColumns?: string[];
}

/** In the order they're offered and written. */
export const DATASETS: readonly ExportDataset[] = ["people", "kudos", "ledger", "redemptions", "awards", "challenges", "qr", "surveys"];

export const DATASET_LABELS: Record<ExportDataset, string> = {
  people: "People",
  kudos: "Kudos",
  ledger: "Points ledger",
  redemptions: "Redemptions",
  awards: "Awards given",
  challenges: "Challenge claims",
  qr: "QR recognitions",
  surveys: "Surveys",
};

/** Only while points are on (points off: no points anywhere). */
export const POINTS_DATASETS: readonly ExportDataset[] = ["ledger", "redemptions"];

/** The most rows one sheet (or CSV) may have. */
export const MAX_SHEET_ROWS = 100_000;

/** A sheet would be over MAX_SHEET_ROWS: the admin narrows the range or the segment. */
export class ReportTooBigError extends Error {
  constructor(public readonly dataset: ExportDataset, public readonly rows: number) {
    super(`${DATASET_LABELS[dataset]} has ${rows.toLocaleString("en-US")} rows, more than the ${MAX_SHEET_ROWS.toLocaleString("en-US")} a report can hold. Narrow the range or pick a segment and try again.`);
    this.name = "ReportTooBigError";
  }
}

export function isDataset(value: string): value is ExportDataset {
  return (DATASETS as readonly string[]).includes(value);
}

export function checkSheetSizes(sheets: readonly Sheet[]): void {
  for (const s of sheets) if (s.rows.length > MAX_SHEET_ROWS) throw new ReportTooBigError(s.dataset, s.rows.length);
}

/** Data rows across sheets (headers not counted). */
export function rowCount(sheets: readonly Sheet[]): number {
  return sheets.reduce((n, s) => n + s.rows.length, 0);
}
