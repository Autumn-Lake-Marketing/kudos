/**
 * Claim messages (Block Kit, our own design): the reviewers' DM about a claim (Approve / Reject
 * while it waits; redrawn with who reviewed it and when), and the claimant's DM with the result.
 * Evidence files are never linked from Slack (only the claim's page on the site, where a signed
 * link is made for admins); an evidence link is shown as the claimant gave it (https only). Points
 * words only while points are on.
 */
import { appLink } from "@/lib/config";
import type { Challenge, ChallengeClaim, Person } from "@/lib/domain/types";
import { challengePointsLine } from "@/lib/challenges/rules";
import { pointsPhrase } from "@/lib/points/math";
import { slackDate } from "@/lib/redemptions/notify";
import { clip, plainText } from "./blockkit";
import type { Block } from "./client";
import { BALANCE_SUBCOMMAND, CLAIM_APPROVE_ACTION_ID, CLAIM_REJECT_ACTION_ID, CLAIM_REJECT_CALLBACK_ID } from "./ids";
import { escapeMrkdwn, mention, quote } from "./mrkdwn";

const section = (text: string, blockId?: string): Block => ({ type: "section", ...(blockId ? { block_id: blockId } : {}), text: { type: "mrkdwn", text: clip(text, 3000) } });
const context = (text: string): Block => ({ type: "context", elements: [{ type: "mrkdwn", text: clip(text, 3000) }] });

/** "by @X" (or their saved name/email). */
function reviewerText(claim: Pick<ChallengeClaim, "reviewedBy">, reviewer: Pick<Person, "slackUserId" | "displayName"> | null | undefined): string {
  if (reviewer) return `by ${mention(reviewer)}`;
  return claim.reviewedBy ? `by ${escapeMrkdwn(claim.reviewedBy)}` : "";
}

/** Where a claim stands once it's no longer waiting, for the reviewers' message (points words only with points on). */
export function claimStatusLine(claim: ChallengeClaim, reviewer: Pick<Person, "slackUserId" | "displayName"> | null | undefined, pointsEnabled = false): string | null {
  const when = claim.reviewedAt ? ` · ${slackDate(claim.reviewedAt)}` : "";
  if (claim.status === "approved") return `:white_check_mark: *Approved* ${reviewerText(claim, reviewer)}${when}${pointsEnabled && claim.points > 0 ? `. ${pointsPhrase(claim.points)} added.` : ""}`;
  if (claim.status === "rejected") return `:leftwards_arrow_with_hook: *Not approved* ${reviewerText(claim, reviewer)}${when}${claim.reviewNote ? `: ${escapeMrkdwn(claim.reviewNote)}` : ""}`;
  if (claim.status === "withdrawn") return ":leftwards_arrow_with_hook: *Withdrawn* by the person who claimed it.";
  return null;
}

/** Evidence, as shown to reviewers: the link, and/or that a file is on the claim's page. */
function evidenceLines(claim: Pick<ChallengeClaim, "evidenceUrl" | "evidencePath" | "evidenceName">, page: string | null): string[] {
  const lines: string[] = [];
  if (claim.evidenceUrl) lines.push(`:link: Evidence link: <${claim.evidenceUrl}|${escapeMrkdwn(clip(claim.evidenceUrl, 120))}>`);
  if (claim.evidencePath) lines.push(`:paperclip: A file is attached (${escapeMrkdwn(claim.evidenceName ?? "evidence")}): ${page ? `<${page}|open the claim on the Kudos site>` : "open the claim on the Kudos site"}`);
  return lines;
}

export interface ClaimMessageContext {
  challenge: Pick<Challenge, "title" | "points">;
  claimant: Pick<Person, "slackUserId" | "displayName"> | null;
  reviewer?: Pick<Person, "slackUserId" | "displayName"> | null;
  pointsEnabled: boolean;
}

/** The reviewers' DM about a claim. */
export function adminClaimMessage(claim: ChallengeClaim, ctx: ClaimMessageContext): { text: string; blocks: Block[] } {
  const who = ctx.claimant ? mention(ctx.claimant) : "someone";
  const headline = `:memo: *New challenge claim* from ${who}: *${escapeMrkdwn(ctx.challenge.title)}*`;
  const page = appLink(`/admin/recognition/claims/${claim.id}`);
  const blocks: Block[] = [section(headline)];
  if (claim.note.trim()) blocks.push(section(quote(escapeMrkdwn(claim.note.trim()))));
  const details = evidenceLines(claim, page);
  const points = challengePointsLine(ctx.challenge.points, ctx.pointsEnabled);
  if (points && claim.status === "submitted") details.push(`:gem: ${points}`);
  if (details.length > 0) blocks.push(section(details.join("\n")));
  const status = claimStatusLine(claim, ctx.reviewer, ctx.pointsEnabled);
  if (status) blocks.push(section(status, "status"));
  if (claim.status === "submitted") {
    blocks.push({
      type: "actions",
      block_id: "claim_actions",
      elements: [
        { type: "button", text: plainText("Approve"), action_id: CLAIM_APPROVE_ACTION_ID, value: claim.id, style: "primary" },
        { type: "button", text: plainText("Reject"), action_id: CLAIM_REJECT_ACTION_ID, value: claim.id, style: "danger" },
      ],
    });
  }
  blocks.push(context(page ? `<${page}|Open the claim>` : "Review it in Kudos admin → Challenge claims"));
  const plainStatus = status ? ` ${status.replace(/<!date\^[^|]*\|([^>]*)>/g, "$1")}` : "";
  return { text: clip(`${headline}${plainStatus}`.replace(/\*/g, ""), 3000), blocks };
}

/** The claimant's DM once it's reviewed. */
export function claimResultDm(claim: ChallengeClaim, ctx: { challenge: Pick<Challenge, "title">; pointsEnabled: boolean }): { text: string; blocks: Block[] } {
  const title = escapeMrkdwn(ctx.challenge.title);
  const blocks: Block[] = [];
  let headline: string;
  if (claim.status === "approved") {
    headline = `:white_check_mark: Your claim for the *${title}* challenge was approved!`;
    blocks.push(section(headline));
    if (ctx.pointsEnabled && claim.points > 0) blocks.push(section(`:gem: *+${pointsPhrase(claim.points)}* added to your balance. Type \`${BALANCE_SUBCOMMAND}\` to see it.`));
    if (claim.reviewNote) blocks.push(section(quote(escapeMrkdwn(claim.reviewNote))));
  } else {
    headline = `:leftwards_arrow_with_hook: Your claim for the *${title}* challenge wasn't approved.`;
    blocks.push(section(headline));
    if (claim.reviewNote) blocks.push(section(`*Why:* ${escapeMrkdwn(claim.reviewNote)}`));
    blocks.push(context("If the challenge is still open, you can send a new claim."));
  }
  const page = appLink(`/challenges/${claim.challengeId}`);
  if (page) blocks.push(context(`<${page}|See the challenge>`));
  return { text: clip(headline.replace(/\*/g, ""), 3000), blocks };
}

export const REJECT_REASON_BLOCK = "reject_reason";

/** "Reject": a small modal asking why (the claimant sees the reason). */
export function rejectModal(claimId: string): Block {
  return {
    type: "modal",
    callback_id: CLAIM_REJECT_CALLBACK_ID,
    private_metadata: claimId,
    title: plainText("Reject claim", 24),
    submit: plainText("Reject", 24),
    close: plainText("Cancel", 24),
    blocks: [
      section("Reject this claim? They'll get a DM with your reason."),
      {
        type: "input",
        block_id: REJECT_REASON_BLOCK,
        label: plainText("Why it wasn't approved", 2000),
        element: { type: "plain_text_input", action_id: "value", multiline: true, max_length: 500, placeholder: plainText("e.g. The screenshot doesn't show the date", 150) },
      },
    ],
  };
}
