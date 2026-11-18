import { appLink } from "@/lib/config";
import type { Person } from "@/lib/domain/types";
import { pointsPhrase } from "@/lib/points/math";
import type { Block } from "./client";
import { BALANCE_COMMAND } from "./ids";
import { joinNames, mention, quote } from "./mrkdwn";

export interface KudosCardInput {
  giver: Person;
  recipients: Person[];
  /** Stored message, already Slack-safe mrkdwn. */
  message: string;
  contextPermalink: string | null;
}

/**
 * The public card posted in the kudos channel. People can react to it like any message. The
 * message speaks for itself: no template label, even when it started from one.
 */
export function kudosCard(input: KudosCardInput): { text: string; blocks: Block[] } {
  const recipients = joinNames(input.recipients.map(mention));
  const headline = `:tada: ${mention(input.giver)} gave kudos to ${recipients}`;
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${headline}*` } },
    { type: "section", text: { type: "mrkdwn", text: quote(input.message) } },
  ];
  const context: string[] = [];
  if (input.contextPermalink) context.push(`<${input.contextPermalink}|See the message they were thanked for>`);
  context.push("Recognize someone with `/kudos`");
  blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });

  return { text: headline, blocks };
}

/** The DM each recipient gets. Points (if any) are only mentioned here, never on the public card. */
export function kudosDm(
  input: KudosCardInput & { recipient: Person; cardPermalink: string | null; points?: number },
): { text: string; blocks: Block[] } {
  const others = input.recipients.filter((r) => r.id !== input.recipient.id);
  const withOthers = others.length > 0 ? ` (together with ${joinNames(others.map(mention))})` : "";
  const points = input.points ?? 0;
  const headline = `:sparkles: You got kudos from ${mention(input.giver)}${withOthers}${points > 0 ? `, with ${pointsPhrase(points)}` : ""}!`;
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${headline}*` } },
    { type: "section", text: { type: "mrkdwn", text: quote(input.message) } },
  ];
  if (points > 0) {
    const shop = appLink("/prizes");
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `:gem: *+${pointsPhrase(points)}* added to your balance. ${shop ? `<${shop}|Browse prizes>` : "Browse prizes on the Kudos site"} or type \`${BALANCE_COMMAND}\`.`,
      },
    });
  }
  const context: string[] = [];
  if (input.cardPermalink) context.push(`<${input.cardPermalink}|See it in the kudos channel>`);
  if (context.length > 0) blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });
  return { text: headline, blocks };
}
