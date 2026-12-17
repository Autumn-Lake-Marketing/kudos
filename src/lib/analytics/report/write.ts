import ExcelJS from "exceljs";
import { strToU8, zipSync } from "fflate";
import { csvCell, neutralizeFormula } from "@/lib/analytics/export";
import { parseIsoDate } from "@/lib/time/zoned";
import type { Cell, Sheet } from "./types";

/**
 * Writes report sheets as CSV (streamed, a page of rows at a time), a zip of CSVs, or an Excel
 * workbook. Every text cell goes through the formula neutralizer (csvCell() / neutralizeFormula()),
 * and the workbook stores text as text (never a formula). Dates in `dateColumns` are real dates in
 * the workbook (local to KUDOS_TIMEZONE, as the YYYY-MM-DD the rows carry).
 */

const line = (cells: readonly Cell[]) => `${cells.map(csvCell).join(",")}\r\n`;

/** One sheet as CSV text (header first, CRLF line ends). */
export function sheetCsv(sheet: Sheet): string {
  return line(sheet.columns) + sheet.rows.map(line).join("");
}

/** Rows per chunk of the streamed CSV. */
export const CSV_CHUNK_ROWS = 1000;

/** One sheet as a CSV stream (like the ledger export: never one big string). */
export function sheetCsvStream(sheet: Sheet, chunkRows = CSV_CHUNK_ROWS): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let next = -1;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (next < 0) {
        controller.enqueue(encoder.encode(line(sheet.columns)));
        next = 0;
        if (sheet.rows.length === 0) controller.close();
        return;
      }
      const chunk = sheet.rows.slice(next, next + chunkRows);
      next += chunk.length;
      if (chunk.length > 0) controller.enqueue(encoder.encode(chunk.map(line).join("")));
      if (next >= sheet.rows.length) controller.close();
    },
  });
}

/** `people.csv`, `kudos.csv`… */
export const csvName = (sheet: Pick<Sheet, "dataset">) => `${sheet.dataset}.csv`;

/** Several sheets as a zip of CSVs (one per dataset). */
export function zipCsv(sheets: readonly Sheet[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const s of sheets) files[csvName(s)] = strToU8(sheetCsv(s));
  return zipSync(files, { level: 6 });
}

/** Excel's limit for one cell's text. */
const MAX_XLSX_TEXT = 32_767;

/** Cell text for the workbook: neutralized and within Excel's limit (never a formula). */
export function xlsxText(text: string): string {
  const safe = neutralizeFormula(text);
  return safe.length > MAX_XLSX_TEXT ? safe.slice(0, MAX_XLSX_TEXT) : safe;
}

/** A workbook with one sheet per dataset: a bold, frozen header row; dates as dates. */
export async function workbook(sheets: readonly Sheet[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Kudos";
  wb.created = new Date(0);
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
    const dateIndexes = new Set((s.dateColumns ?? []).map((c) => s.columns.indexOf(c)).filter((i) => i >= 0));
    ws.columns = s.columns.map((c, i) => ({ header: c, key: `c${i}`, width: Math.min(60, Math.max(12, c.length + 2)), ...(dateIndexes.has(i) ? { style: { numFmt: "yyyy-mm-dd" } } : {}) }));
    ws.getRow(1).font = { bold: true };
    for (const row of s.rows) {
      ws.addRow(
        row.map((cell, i) => {
          if (cell === null) return null;
          if (typeof cell === "number") return cell;
          if (dateIndexes.has(i)) {
            const d = parseIsoDate(cell);
            if (d) return new Date(Date.UTC(d.year, d.month - 1, d.day));
          }
          return xlsxText(cell);
        }),
      );
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}
