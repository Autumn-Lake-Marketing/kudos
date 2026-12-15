import type { Kudos, KudosType, Person } from "@/lib/domain/types";
import { typeLookups, typeOfKudos } from "./analytics";
import { mrkdwnToPlainText } from "@/lib/slack/mrkdwn";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

/**
 * Quote a CSV cell, and neutralize spreadsheet formulas (=, +, -, @) in user-written text.
 * Numbers are written as numbers (so -20 stays a number a spreadsheet can sum).
 */
export function csvCell(value: string | number | null): string {
  const text = value === null ? "" : typeof value === "string" ? neutralizeFormula(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Text a spreadsheet would read as a formula (it starts with =, +, -, @, a tab or a carriage
 * return) gets a leading apostrophe. Every text cell in every export goes through this (CSV and
 * the Excel workbook alike).
 */
export function neutralizeFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export const EXPORT_COLUMNS = [
  "created_at_utc",
  "local_date",
  "giver",
  "giver_email",
  "recipients",
  "recipient_emails",
  "type",
  "message",
  "source",
] as const;

/**
 * One row per kudos; `type` is the title of its kudos type (an old kudos: the type that replaced
 * the template it started from), empty if none.
 */
export function kudosToCsv(kudos: Kudos[], people: Person[], types: KudosType[], timeZone: string): string {
  const row = kudosRowBuilder(people, types, timeZone);
  const lines = [EXPORT_COLUMNS.join(",")];
  for (const k of [...kudos].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) lines.push(row(k).map(csvCell).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** One kudos as the EXPORT_COLUMNS cells (shared by the kudos CSV and the report). */
export function kudosRowBuilder(people: Person[], types: KudosType[], timeZone: string): (k: Kudos) => (string | null)[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  const bySlack = new Map(people.filter((p) => p.slackUserId).map((p) => [p.slackUserId!, p]));
  const lookups = typeLookups(types);
  const name = (id: string) => byId.get(id)?.realName ?? byId.get(id)?.displayName ?? "Unknown";
  const email = (id: string) => byId.get(id)?.email ?? "";
  return (k) => [
    k.createdAt.toISOString(),
    toIsoDate(zonedDate(k.createdAt, timeZone)),
    name(k.giverId),
    email(k.giverId),
    k.recipientIds.map(name).join("; "),
    k.recipientIds.map(email).join("; "),
    typeOfKudos(k, lookups.byId, lookups.byLegacy)?.title ?? "",
    mrkdwnToPlainText(k.message, bySlack),
    k.source,
  ];
}
