/**
 * The weekly requests digest (pure): what's waiting for one approver (oldest first, each with a link
 * to its page) and what was handled in the past week. The same facts as the Requests page: who, the
 * reward and its option, the points. Never a gift card code or link, an address, or what it cost us.
 */
import { appLink } from "@/lib/config";
import type { Redemption } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";
import { pointsPhrase } from "@/lib/points/math";
import { escapeHtml, htmlButton, htmlFooter, htmlWrap, oneLine } from "./layout";
import type { EmailMessage } from "./mailer";

/** Rows listed per section; the rest are counted and one click away. */
export const DIGEST_ROWS = 20;

export interface DigestRow {
  redemption: Pick<Redemption, "id" | "prizeName" | "optionLabel" | "points" | "requestedAt">;
  /** Who asked. */
  requester: string;
  /** Handled rows: where it stands ("Delivered", "Declined"). */
  status?: string;
}

export interface DigestContent {
  /** Waiting for someone who handles requests, oldest first. */
  waiting: readonly DigestRow[];
  /** Handled in the past week, newest first. */
  handled: readonly DigestRow[];
}

const requests = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "request" : "requests"}`;

export function digestEmail({ waiting, handled }: DigestContent, timeZone: string): Omit<EmailMessage, "to" | "idempotencyKey"> {
  const subject = oneLine(
    waiting.length > 0 ? `Kudos: ${requests(waiting.length)} ${waiting.length === 1 ? "needs" : "need"} action` : `Kudos: nothing waiting, ${requests(handled.length)} handled this week`,
  );
  const item = (r: DigestRow["redemption"]) => `${r.prizeName}${r.optionLabel ? ` (${r.optionLabel})` : ""}`;
  const facts = (row: DigestRow) => `${pointsPhrase(row.redemption.points)} · asked ${formatDate(row.redemption.requestedAt, timeZone)}${row.status ? ` · ${row.status}` : ""}`;
  const sections = [
    { title: waiting.length > 0 ? `Waiting for you: ${requests(waiting.length)}` : "Nothing is waiting. All caught up.", rows: waiting },
    ...(handled.length > 0 ? [{ title: `Handled in the past week: ${requests(handled.length)}`, rows: handled }] : []),
  ];
  const all = appLink("/admin/redemptions");
  const footer = "You get this once a week because you handle reward requests in Kudos. Turn it off in Kudos admin → Overview → Request notifications.";

  const text = [
    ...sections.flatMap(({ title, rows }) => [
      title,
      ...rows.slice(0, DIGEST_ROWS).map((row) => {
        const link = appLink(`/admin/redemptions/${row.redemption.id}`);
        return `- ${row.requester}: ${item(row.redemption)}, ${facts(row)}${link ? `\n  ${link}` : ""}`;
      }),
      ...(rows.length > DIGEST_ROWS ? [`- and ${rows.length - DIGEST_ROWS} more`] : []),
      "",
    ]),
    all ? `All requests: ${all}` : "See them in Kudos admin → Requests.",
    "",
    footer,
  ].join("\n");

  const html = htmlWrap([
    ...sections.flatMap(({ title, rows }) => [
      `<h2 style="margin: 0 0 8px; font-size: 17px">${escapeHtml(title)}</h2>`,
      ...(rows.length > 0
        ? [
            '<ul style="margin: 0 0 20px; padding: 0; list-style: none">',
            ...rows.slice(0, DIGEST_ROWS).map((row) => {
              const link = appLink(`/admin/redemptions/${row.redemption.id}`);
              const name = `${escapeHtml(row.requester)}: ${escapeHtml(item(row.redemption))}`;
              return `<li style="margin: 0; padding: 10px 0; border-top: 1px solid #e1e0d9">${link ? `<a href="${escapeHtml(link)}" style="color: #5b45c9; font-weight: 600; text-decoration: none">${name}</a>` : `<strong>${name}</strong>`}<br><span style="color: #52514e; font-size: 14px">${escapeHtml(facts(row))}</span></li>`;
            }),
            ...(rows.length > DIGEST_ROWS ? [`<li style="margin: 0; padding: 10px 0; border-top: 1px solid #e1e0d9; color: #52514e">and ${rows.length - DIGEST_ROWS} more</li>`] : []),
            "</ul>",
          ]
        : []),
    ]),
    all ? htmlButton(all, "Open requests") : '<p style="margin: 20px 0">See them in Kudos admin → Requests.</p>',
    htmlFooter(footer, { href: appLink("/admin/overview"), label: "Change it" }),
  ]);
  return { subject, html, text };
}
