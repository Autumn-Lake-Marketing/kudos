import type { KudosStore } from "@/lib/data/store";
import type { CelebrationDate, Person } from "@/lib/domain/types";
import { parseCsv } from "./csv";
import { anniversaryDate, birthdayDate, parseBirthday, parseStartDate } from "./dates";

export interface ImportRowError {
  line: number;
  message: string;
  raw: string;
}

export interface CelebrationImportPlan {
  updates: CelebrationDate[];
  errors: ImportRowError[];
  /** Data rows read (excluding the header and blank lines). */
  rowsRead: number;
  rowsOk: number;
}

export const MAX_IMPORT_ROWS = 5000;

const COLUMN_ALIASES: Record<string, "email" | "slack" | "birthday" | "start"> = {
  email: "email",
  "e-mail": "email",
  work_email: "email",
  slack_user_id: "slack",
  slack_id: "slack",
  birthday: "birthday",
  birth_date: "birthday",
  date_of_birth: "birthday",
  work_start_date: "start",
  start_date: "start",
  hire_date: "start",
  anniversary: "start",
};

export const CSV_TEMPLATE = "email,birthday,work_start_date\nmaya.cohen@example.com,03-14,2017-04-02\n";

/**
 * Plans a birthday / work-anniversary import. Good rows become updates; every bad row is
 * reported with its line number and reason (never silently dropped). Empty cells leave the
 * existing date unchanged.
 */
export function planCelebrationImport(csvText: string, people: Person[]): CelebrationImportPlan {
  const plan: CelebrationImportPlan = { updates: [], errors: [], rowsRead: 0, rowsOk: 0 };
  const records = parseCsv(csvText).filter((r) => r.cells.some((c) => c.trim() !== ""));
  const header = records.shift();
  if (!header) {
    plan.errors.push({ line: 1, message: "The file is empty. Expected a header row: email,birthday,work_start_date", raw: "" });
    return plan;
  }

  const columns = header.cells.map((c) => COLUMN_ALIASES[c.trim().toLowerCase().replace(/\s+/g, "_")] ?? null);
  const col = (name: string) => columns.indexOf(name as never);
  if (col("email") < 0 && col("slack") < 0) {
    plan.errors.push({ line: header.line, message: "Header needs an email (or slack_user_id) column.", raw: header.raw });
    return plan;
  }
  if (col("birthday") < 0 && col("start") < 0) {
    plan.errors.push({ line: header.line, message: "Header needs a birthday and/or work_start_date column.", raw: header.raw });
    return plan;
  }

  const byEmail = new Map(people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p]));
  const bySlack = new Map(people.filter((p) => p.slackUserId).map((p) => [p.slackUserId!, p]));
  const seen = new Map<string, number>();

  for (const record of records) {
    plan.rowsRead += 1;
    const fail = (message: string) => plan.errors.push({ line: record.line, message, raw: record.raw });
    if (plan.rowsRead > MAX_IMPORT_ROWS) {
      fail(`Too many rows; only the first ${MAX_IMPORT_ROWS} were processed.`);
      break;
    }
    if (record.cells.length !== header.cells.length) {
      fail(`Expected ${header.cells.length} columns but found ${record.cells.length}.`);
      continue;
    }
    const cell = (name: string) => (col(name) >= 0 ? (record.cells[col(name)] ?? "").trim() : "");

    const email = cell("email").toLowerCase();
    const slackId = cell("slack");
    if (!email && !slackId) {
      fail("Missing email.");
      continue;
    }
    const person = (email && byEmail.get(email)) || (slackId && bySlack.get(slackId)) || null;
    if (!person) {
      fail(`No person found for ${email || slackId}. Run the Slack user sync first, or check the spelling.`);
      continue;
    }
    const earlier = seen.get(person.id);
    if (earlier !== undefined) {
      fail(`${person.displayName} already appears on line ${earlier}.`);
      continue;
    }

    const birthdayText = cell("birthday");
    const startText = cell("start");
    if (!birthdayText && !startText) {
      fail("No birthday or work start date on this row.");
      continue;
    }

    const rowUpdates: CelebrationDate[] = [];
    const problems: string[] = [];
    if (birthdayText) {
      const b = parseBirthday(birthdayText);
      if (b.ok) rowUpdates.push(birthdayDate(person.id, b.value));
      else problems.push(b.error);
    }
    if (startText) {
      const s = parseStartDate(startText);
      if (s.ok) rowUpdates.push(anniversaryDate(person.id, s.value));
      else problems.push(s.error);
    }
    if (problems.length > 0) {
      fail(`${problems.join(" ")} Row not imported.`);
      continue;
    }

    seen.set(person.id, record.line);
    plan.updates.push(...rowUpdates);
    plan.rowsOk += 1;
  }
  return plan;
}

/** Saves every good row at once: if the save fails, nothing from the file is saved (no half import). */
export async function applyCelebrationImport(store: KudosStore, plan: CelebrationImportPlan): Promise<number> {
  await store.setCelebrations(plan.updates);
  return plan.updates.length;
}
