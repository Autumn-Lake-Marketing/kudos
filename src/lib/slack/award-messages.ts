/**
 * Spot award messages (Block Kit, our own design): the card posted in the kudos channel and the
 * recipient's DM. Like kudos, points are never on the public card, only in the DM (and only while
 * points are on). The message is plain text from a form, escaped here.
 */
import { appLink } from "@/lib/config";
import type { Award, Person } from "@/lib/domain/types";
import { DEFAULT_AWARD_EMOJI } from "@/lib/awards/rules";
import { pointsPhrase } from "@/lib/points/math";
import { clip } from "./blockkit";
import type { Block } from "./client";
import { BALANCE_SUBCOMMAND } from "./ids";
import { escapeMrkdwn, mention, quote } from "./mrkdwn";

const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) } });

/** The award's emoji as Slack shows it (an emoji code or an emoji; empty = the trophy). */
export function awardEmoji(award: Pick<Award, "emoji">): string {
  const e = award.emoji.trim();
  return e ? escapeMrkdwn(e) : DEFAULT_AWARD_EMOJI;
}

/** The public card in the kudos channel. */
export function awardCard(input: { award: Pick<Award, "name" | "emoji" | "description">; giver: Person; recipient: Person; message: string }): { text: string; blocks: Block[] } {
  const name = escapeMrkdwn(input.award.name);
  const headline = `${awardEmoji(input.award)} ${mention(input.recipient)} received the *${name}* award from ${mention(input.giver)}`;
  const blocks: Block[] = [section(headline), section(quote(escapeMrkdwn(input.message)))];
  if (input.award.description.trim()) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: clip(`_${escapeMrkdwn(input.award.description.trim())}_`, 3000) }] });
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "A spot award · Recognize someone with `/kudos`" }] });
  return { text: clip(headline.replace(/\*/g, ""), 3000), blocks };
}

/** The recipient's DM: the award, the message, the points (only when there are some), a link to the card. */
export function awardDm(input: { award: Pick<Award, "name" | "emoji">; giver: Person; message: string; points: number; cardPermalink: string | null }): { text: string; blocks: Block[] } {
  const headline = `${awardEmoji(input.award)} You received the *${escapeMrkdwn(input.award.name)}* award from ${mention(input.giver)}!`;
  const blocks: Block[] = [section(headline), section(quote(escapeMrkdwn(input.message)))];
  if (input.points > 0) {
    const shop = appLink("/rewards");
    blocks.push(section(`:gem: *+${pointsPhrase(input.points)}* added to your balance. ${shop ? `<${shop}|Browse rewards>` : "Browse rewards on the Kudos site"} or type \`${BALANCE_SUBCOMMAND}\`.`));
  }
  if (input.cardPermalink) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `<${input.cardPermalink}|See it in the kudos channel>` }] });
  return { text: clip(headline.replace(/\*/g, ""), 3000), blocks };
}
