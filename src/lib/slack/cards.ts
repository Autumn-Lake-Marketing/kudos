import { appLink } from "@/lib/config";
import type { MessageTemplate, Person } from "@/lib/domain/types";
import { pointsPhrase } from "@/lib/points/math";
import type { Block } from "./client";
import { escapeMrkdwn, joinNames, mention, quote } from "./mrkdwn";

export interface KudosCardInput {
  giver: Person;
  recipients: Person[];
  value: MessageTemplate | null;
  /** Stored message, already Slack-safe mrkdwn. */
  message: string;
  contextPermalink: string | null;
}

/** Admin-entered text: escaped like messages, so a value named "<!channel>" can't ping anyone. */
function valueLine(value: MessageTemplate | null): string | null {
  return value ? `${escapeMrkdwn(value.emoji)} *${escapeMrkdwn(value.name)}*` : null;
}

/** The public card posted in the kudos channel. People can react to it like any message. */
export function kudosCard(input: KudosCardInput): { text: string; blocks: Block[] } {
  const recipients = joinNames(input.recipients.map(mention));
  const headline = `:tada: ${mention(input.giver)} gave kudos to ${recipients}`;
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${headline}*` } },
    { type: "section", text: { type: "mrkdwn", text: quote(input.message) } },
  ];
  const context: string[] = [];
  const value = valueLine(input.value);
  if (value) context.push(value);
  if (input.contextPermalink) context.push(`<${input.contextPermalink}|See the message they were thanked for>`);
  context.push("Recognize someone with `/kudos`");
  blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });

  return { text: `${headline}${input.value ? ` for ${escapeMrkdwn(input.value.name)}` : ""}`, blocks };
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
        text: `:gem: *+${pointsPhrase(points)}* added to your balance. ${shop ? `<${shop}|Browse prizes>` : "Browse prizes on the Kudos site"} or type \`/kudos balance\`.`,
      },
    });
  }
  const context: string[] = [];
  const value = valueLine(input.value);
  if (value) context.push(value);
  if (input.cardPermalink) context.push(`<${input.cardPermalink}|See it in the kudos channel>`);
  if (context.length > 0) blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });
  return { text: headline, blocks };
}
