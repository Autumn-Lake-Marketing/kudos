import type { CompanyValue, Person } from "@/lib/domain/types";
import type { Block } from "./client";
import { joinNames, mention, quote } from "./mrkdwn";

export interface KudosCardInput {
  giver: Person;
  recipients: Person[];
  value: CompanyValue | null;
  /** Stored message, already Slack-safe mrkdwn. */
  message: string;
  contextPermalink: string | null;
}

function valueLine(value: CompanyValue | null): string | null {
  return value ? `${value.emoji} *${value.name}*` : null;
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

  return { text: `${headline}${input.value ? ` for ${input.value.name}` : ""}`, blocks };
}

/** The DM each recipient gets. */
export function kudosDm(
  input: KudosCardInput & { recipient: Person; cardPermalink: string | null },
): { text: string; blocks: Block[] } {
  const others = input.recipients.filter((r) => r.id !== input.recipient.id);
  const withOthers = others.length > 0 ? ` (together with ${joinNames(others.map(mention))})` : "";
  const headline = `:sparkles: You got kudos from ${mention(input.giver)}${withOthers}!`;
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${headline}*` } },
    { type: "section", text: { type: "mrkdwn", text: quote(input.message) } },
  ];
  const context: string[] = [];
  const value = valueLine(input.value);
  if (value) context.push(value);
  if (input.cardPermalink) context.push(`<${input.cardPermalink}|See it in the kudos channel>`);
  if (context.length > 0) blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });
  return { text: headline, blocks };
}
