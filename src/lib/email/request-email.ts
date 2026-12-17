/**
 * The email about a reward request (pure): the same summary as the Slack DM (who asked, for what,
 * how many points, their answers, the city and country it ships to) and an "Open the request"
 * button. Plain HTML and text. Never a gift card code or link, what it cost us, or a buy link
 * (the Redemption carries none of those to here; costs and buy links live in other tables).
 */
import { appLink } from "@/lib/config";
import type { Person, Redemption } from "@/lib/domain/types";
import { answersText } from "@/lib/points/amounts";
import { pointsPhrase } from "@/lib/points/math";
import type { EmailMessage } from "./mailer";

export interface RequestEmailContext {
  requester: Pick<Person, "displayName" | "realName"> | null;
  /** Hours it has waited, for a reminder; null for the new-request email. */
  reminderHours?: number | null;
  /** How approval modes handled it (e.g. approved automatically), as in the Slack DM. */
  note?: string | null;
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** One line for a subject: no line breaks, at most 150 characters. */
const oneLine = (text: string, max = 150) => {
  const flat = text.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return flat.length <= max ? flat : `${[...flat].slice(0, max - 1).join("")}…`;
};

export function requestEmail(r: Redemption, ctx: RequestEmailContext): Omit<EmailMessage, "to" | "idempotencyKey"> {
  const who = ctx.requester?.realName ?? ctx.requester?.displayName ?? "Someone";
  const item = `${r.prizeName}${r.optionLabel ? ` (${r.optionLabel})` : ""}`;
  const reminder = typeof ctx.reminderHours === "number" && ctx.reminderHours > 0;
  const subject = oneLine(reminder ? `Reminder: ${who}'s request for ${item} still needs action` : `New reward request: ${item} from ${who}`);
  const headline = reminder
    ? `${who}'s request for ${item} (${pointsPhrase(r.points)}) has waited more than ${ctx.reminderHours} hours and still needs action.`
    : `${who} asked for ${item} for ${pointsPhrase(r.points)}.`;
  const details: string[] = [];
  const answers = answersText(r.answers);
  if (answers) details.push(answers);
  if (r.shipping) details.push(`Ships to ${r.shipping.city}, ${r.shipping.country}`);
  if (ctx.note) details.push(ctx.note);
  const link = appLink(`/admin/redemptions/${r.id}`);
  const footer = "You get this because you handle reward requests in Kudos. Turn these emails off in Kudos admin → Overview → Request notifications.";

  const text = [headline, ...details, link ? `Open the request: ${link}` : "Open it in Kudos admin → Requests.", "", footer].join("\n");
  const html = [
    '<div style="font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; font-size: 15px; line-height: 1.5; color: #0b0b0b; max-width: 560px">',
    `<p style="margin: 0 0 12px">${escapeHtml(headline)}</p>`,
    ...details.map((d) => `<p style="margin: 0 0 8px; color: #52514e">${escapeHtml(d)}</p>`),
    link
      ? `<p style="margin: 20px 0"><a href="${escapeHtml(link)}" style="display: inline-block; padding: 10px 18px; border-radius: 8px; background: #5b45c9; color: #ffffff; text-decoration: none; font-weight: 600">Open the request</a></p>`
      : '<p style="margin: 20px 0">Open it in Kudos admin → Requests.</p>',
    `<p style="margin: 24px 0 0; font-size: 13px; color: #898781">${escapeHtml(footer)}</p>`,
    "</div>",
  ].join("\n");
  return { subject, html, text };
}
