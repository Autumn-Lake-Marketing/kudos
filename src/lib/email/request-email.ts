/**
 * The email about a reward request (pure): the same summary as the Slack DM (who asked, for what,
 * how many points, their answers, the city and country it ships to), an "Open the request"
 * button and a link to every request. Plain HTML and text. Never a gift card code or link, what it cost us, or a buy link
 * (the Redemption carries none of those to here; costs and buy links live in other tables).
 */
import { appLink } from "@/lib/config";
import type { Person, Redemption } from "@/lib/domain/types";
import { answersText } from "@/lib/points/amounts";
import { pointsPhrase } from "@/lib/points/math";
import { escapeHtml, htmlButton, htmlFooter, htmlWrap, oneLine } from "./layout";
import type { EmailMessage } from "./mailer";

export interface RequestEmailContext {
  requester: Pick<Person, "displayName" | "realName"> | null;
  /** Hours it has waited, for a reminder; null for the new-request email. */
  reminderHours?: number | null;
  /** How approval modes handled it (e.g. approved automatically), as in the Slack DM. */
  note?: string | null;
}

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
  const all = appLink("/admin/redemptions");
  const footer = "You get this because you handle reward requests in Kudos. Turn these emails off in Kudos admin → Overview → Request notifications.";

  const text = [headline, ...details, link ? `Open the request: ${link}` : "Open it in Kudos admin → Requests.", ...(all ? [`All requests: ${all}`] : []), "", footer].join("\n");
  const html = htmlWrap([
    `<p style="margin: 0 0 12px">${escapeHtml(headline)}</p>`,
    ...details.map((d) => `<p style="margin: 0 0 8px; color: #52514e">${escapeHtml(d)}</p>`),
    link ? htmlButton(link, "Open the request") : '<p style="margin: 20px 0">Open it in Kudos admin → Requests.</p>',
    ...(all ? [`<p style="margin: 0"><a href="${escapeHtml(all)}" style="color: #5b45c9">See all requests</a></p>`] : []),
    htmlFooter(footer, { href: appLink("/admin/overview"), label: "Change it" }),
  ]);
  return { subject, html, text };
}
