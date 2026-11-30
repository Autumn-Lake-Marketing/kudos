/**
 * QR note messages (Block Kit, our own design). Everything a visitor or teammate typed is escaped
 * with slackSafe() / slackSafeName() (no <!channel>, @here, <@U…> or <url|label> can be written),
 * and a visitor's email is never in any of them.
 *
 * - The moderators' DM: who it's from (name and organization only), who it's for, the message;
 *   Approve / Reject / Mark spam while it waits (Reject and spam ask first); redrawn with who
 *   decided and when.
 * - The kudos channel card for an approved visitor note, marked as from a visitor.
 * - The recipient's DM about it.
 */
import { appLink } from "@/lib/config";
import type { Person, QrCode, QrRecognition } from "@/lib/domain/types";
import { slackSafe, slackSafeName } from "@/lib/qr/text";
import { slackDate } from "@/lib/redemptions/notify";
import { clip, plainText } from "./blockkit";
import type { Block } from "./client";
import { QR_APPROVE_ACTION_ID, QR_REJECT_ACTION_ID, QR_SPAM_ACTION_ID } from "./ids";
import { escapeMrkdwn, joinNames, mention, quote } from "./mrkdwn";

const section = (text: string, blockId?: string): Block => ({ type: "section", ...(blockId ? { block_id: blockId } : {}), text: { type: "mrkdwn", text: clip(text, 3000) } });
const context = (text: string): Block => ({ type: "context", elements: [{ type: "mrkdwn", text: clip(text, 3000) }] });

/** "*Dana Visitor* from *Acme*" (escaped; no email, ever). */
export function visitorLine(r: Pick<QrRecognition, "submitterName" | "submitterOrg">): string {
  const name = slackSafeName(r.submitterName) || "A visitor";
  const org = r.submitterOrg ? slackSafeName(r.submitterOrg) : "";
  return org ? `*${name}* from *${org}*` : `*${name}*`;
}

function recipientsText(recipients: readonly Pick<Person, "slackUserId" | "displayName">[]): string {
  return recipients.length > 0 ? joinNames(recipients.map((p) => mention(p))) : "someone on the team";
}

const DECISION_WORDS = { approved: "Approved", rejected: "Not shared", spam: "Marked as spam" } as const;

/** Where a note stands once it's decided, for the moderators' DM. */
export function qrStatusLine(r: QrRecognition, moderator: Pick<Person, "slackUserId" | "displayName"> | null | undefined): string | null {
  if (r.status === "pending") return null;
  const who = moderator ? ` by ${mention(moderator)}` : r.moderatedBy ? ` by ${escapeMrkdwn(r.moderatedBy)}` : "";
  const when = r.moderatedAt ? ` · ${slackDate(r.moderatedAt)}` : "";
  const icon = r.status === "approved" ? ":white_check_mark:" : r.status === "spam" ? ":no_entry_sign:" : ":leftwards_arrow_with_hook:";
  // "Shared" only once the post is saved (a failed post is tried again by the daily run, then redrawn).
  const after = r.status === "approved" ? (r.mode === "internal" ? " Sent as a kudos." : r.slackMessageTs ? " Shared in the kudos channel." : "") : "";
  return `${icon} *${DECISION_WORDS[r.status]}*${who}${when}.${after}`;
}

export interface QrModeratorContext {
  code: Pick<QrCode, "label"> | null;
  recipients: readonly Pick<Person, "slackUserId" | "displayName">[];
  giver?: Pick<Person, "slackUserId" | "displayName"> | null;
  moderator?: Pick<Person, "slackUserId" | "displayName"> | null;
}

/** The moderators' DM about a note. */
export function qrModeratorMessage(r: QrRecognition, ctx: QrModeratorContext): { text: string; blocks: Block[] } {
  const via = ctx.code ? ` via *${escapeMrkdwn(ctx.code.label)}*` : "";
  const headline =
    r.mode === "external"
      ? `:inbox_tray: *A visitor recognized ${recipientsText(ctx.recipients)}*${via}`
      : `:inbox_tray: *${ctx.giver ? mention(ctx.giver) : visitorLine(r)} wants to recognize ${recipientsText(ctx.recipients)}*${via}`;
  const blocks: Block[] = [section(headline)];
  if (r.mode === "external") blocks.push(section(`*From:* ${visitorLine(r)}`));
  blocks.push(section(quote(slackSafe(r.message))));
  const status = qrStatusLine(r, ctx.moderator);
  if (status) blocks.push(section(status, "status"));
  if (r.status === "pending") {
    blocks.push({
      type: "actions",
      block_id: "qr_actions",
      elements: [
        { type: "button", text: plainText(r.mode === "external" ? "Approve and share" : "Approve"), action_id: QR_APPROVE_ACTION_ID, value: r.id, style: "primary" },
        {
          type: "button",
          text: plainText("Reject"),
          action_id: QR_REJECT_ACTION_ID,
          value: r.id,
          confirm: { title: plainText("Reject this note?", 100), text: plainText("Nothing is posted, and the sender isn't told.", 300), confirm: plainText("Reject", 30), deny: plainText("Cancel", 30) },
        },
        {
          type: "button",
          text: plainText("Mark spam"),
          action_id: QR_SPAM_ACTION_ID,
          value: r.id,
          style: "danger",
          confirm: {
            title: plainText("Mark as spam?", 100),
            text: plainText("Nothing is posted, and notes from the same sender on this code are refused for 24 hours.", 300),
            confirm: plainText("Mark spam", 30),
            deny: plainText("Cancel", 30),
            style: "danger",
          },
        },
      ],
    });
  }
  const page = appLink("/admin/recognition/qr-inbox");
  blocks.push(context(page ? `<${page}|Open the QR inbox>` : "Review it in Kudos admin → QR inbox"));
  const plainStatus = status ? ` ${status.replace(/<!date\^[^|]*\|([^>]*)>/g, "$1")}` : "";
  return { text: clip(`${headline}${plainStatus}`.replace(/\*/g, ""), 3000), blocks };
}

/** The kudos channel card for an approved visitor note. */
export function visitorCard(r: QrRecognition, recipients: readonly Pick<Person, "slackUserId" | "displayName">[]): { text: string; blocks: Block[] } {
  const headline = `:wave: ${visitorLine(r)} recognized ${recipientsText(recipients)}`;
  return {
    text: clip(headline.replace(/\*/g, ""), 3000),
    blocks: [section(headline), section(quote(slackSafe(r.message))), context(":speech_balloon: From a visitor, shared through a Kudos QR code after a quick review")],
  };
}

/** The recipient's DM about an approved visitor note. */
export function visitorDm(r: QrRecognition, cardPermalink: string | null): { text: string; blocks: Block[] } {
  const headline = `:wave: A visitor recognized you! ${visitorLine(r)} wrote:`;
  const blocks: Block[] = [section(headline), section(quote(slackSafe(r.message)))];
  const feedback = appLink("/feedback#visitors");
  const links = [cardPermalink ? `<${cardPermalink}|See it in the kudos channel>` : null, feedback ? `<${feedback}|See it on your Feedback page>` : null].filter(Boolean);
  if (links.length > 0) blocks.push(context(links.join(" · ")));
  return { text: clip(headline.replace(/\*/g, ""), 3000), blocks };
}
