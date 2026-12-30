export interface CsvRecord {
  /** 1-based line number where the record starts. */
  line: number;
  cells: string[];
  raw: string;
}

/** Minimal RFC 4180 parser: quoted fields, "" escapes, newlines inside quotes, CRLF, BOM. */
export function parseCsv(text: string): CsvRecord[] {
  const input = text.replace(/^﻿/, "");
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let recordStart = 0;

  const endRecord = (endIndex: number) => {
    cells.push(cell);
    records.push({ line: recordLine, cells, raw: input.slice(recordStart, endIndex).replace(/\r$/, "") });
    cells = [];
    cell = "";
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && cell === "") {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      endRecord(i);
      line++;
      recordLine = line;
      recordStart = i + 1;
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || cells.length > 0 || inQuotes) endRecord(input.length);
  return records;
}
