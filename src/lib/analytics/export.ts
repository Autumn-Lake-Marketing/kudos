import type { MessageTemplate, Kudos, Person } from "@/lib/domain/types";
import { mrkdwnToPlainText } from "@/lib/slack/mrkdwn";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";

/**
 * Quote a CSV cell, and neutralize spreadsheet formulas (=, +, -, @) in user-written text.
 * Numbers are written as numbers (so -20 stays a number a spreadsheet can sum).
 */
export function csvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const EXPORT_COLUMNS = [
  "created_at_utc",
  "local_date",
  "giver",
  "giver_email",
  "recipients",
  "recipient_emails",
  "template",
  "message",
  "source",
] as const;

/** One row per kudos; `template` is the label of the template it started from (empty if none). */
export function kudosToCsv(kudos: Kudos[], people: Person[], templates: MessageTemplate[], timeZone: string): string {
  const byId = new Map(people.map((p) => [p.id, p]));
  const bySlack = new Map(people.filter((p) => p.slackUserId).map((p) => [p.slackUserId!, p]));
  const templateById = new Map(templates.map((t) => [t.id, t]));
  const name = (id: string) => byId.get(id)?.realName ?? byId.get(id)?.displayName ?? "Unknown";
  const email = (id: string) => byId.get(id)?.email ?? "";

  const lines = [EXPORT_COLUMNS.join(",")];
  for (const k of [...kudos].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    lines.push(
      [
        k.createdAt.toISOString(),
        toIsoDate(zonedDate(k.createdAt, timeZone)),
        name(k.giverId),
        email(k.giverId),
        k.recipientIds.map(name).join("; "),
        k.recipientIds.map(email).join("; "),
        k.templateId ? (templateById.get(k.templateId)?.name ?? "") : "",
        mrkdwnToPlainText(k.message, bySlack),
        k.source,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
