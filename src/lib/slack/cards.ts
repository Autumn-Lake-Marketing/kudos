import { appLink } from "@/lib/config";
import type { KudosGif, Person } from "@/lib/domain/types";
import { pointsPhrase } from "@/lib/points/math";
import type { Block } from "./client";
import { clip } from "./blockkit";
import { BALANCE_SUBCOMMAND, GIVE_KUDOS_ACTION_ID } from "./ids";
import { escapeMrkdwn, joinNames, mention, quote } from "./mrkdwn";

export interface KudosCardInput {
  giver: Person;
  recipients: Person[];
  /** Stored message, already Slack-safe mrkdwn. */
  message: string;
  contextPermalink: string | null;
  /** A kudos card: its image (the card PNG) and title. Null or missing = today's plain card. */
  card?: { title: string; imageUrl: string } | null;
  /** The GIF the giver picked (shown under the card). Null or missing = none. */
  gif?: Pick<KudosGif, "url" | "alt" | "provider"> | null;
}

/** A context line on the post and each DM: anyone can add a GIF in the thread (needs the GIPHY app in the workspace). */
export const THREAD_GIF_HINT = "Add a GIF: reply in this thread with /giphy";

/** The GIF as a picture (with its alt text), and the KLIPY line when it came from KLIPY. */
function gifBlocks(gif: KudosCardInput["gif"]): Block[] {
  if (!gif) return [];
  const blocks: Block[] = [{ type: "image", image_url: gif.url, alt_text: clip(gif.alt?.trim() || "GIF", 2000) }];
  if (gif.provider === "klipy") blocks.push({ type: "context", elements: [{ type: "plain_text", text: "Powered by KLIPY", emoji: true }] });
  if (gif.provider === "giphy") blocks.push({ type: "context", elements: [{ type: "plain_text", text: "Powered by GIPHY", emoji: true }] });
  return blocks;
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
  if (input.card) {
    // The picture under the text (the text stays for notifications and screen readers).
    blocks.push({ type: "image", image_url: input.card.imageUrl, alt_text: clip(`${input.card.title} kudos card`, 2000), title: { type: "plain_text", text: clip(input.card.title, 200), emoji: true } });
  }
  // The GIF goes under the card (card = what it's for, GIF = the fun bit).
  blocks.push(...gifBlocks(input.gif));
  if (input.card) {
    blocks.push({ type: "actions", block_id: "kudos_card_actions", elements: [{ type: "button", action_id: GIVE_KUDOS_ACTION_ID, text: { type: "plain_text", text: "Give Kudos", emoji: true }, style: "primary" }] });
  }
  const context: string[] = [];
  if (input.contextPermalink) context.push(`<${input.contextPermalink}|See the message they were thanked for>`);
  context.push("Recognize someone with `/kudos`");
  context.push(THREAD_GIF_HINT);
  blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });

  // The notification text is mrkdwn: an admin's type title is escaped so it can't ping anyone.
  return { text: input.card ? `${headline} (${escapeMrkdwn(input.card.title)})` : headline, blocks };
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
    ...gifBlocks(input.gif),
  ];
  if (points > 0) {
    const shop = appLink("/prizes");
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `:gem: *+${pointsPhrase(points)}* added to your balance. ${shop ? `<${shop}|Browse prizes>` : "Browse prizes on the Kudos site"} or type \`${BALANCE_SUBCOMMAND}\`.`,
      },
    });
  }
  const context: string[] = [];
  if (input.cardPermalink) context.push(`<${input.cardPermalink}|See it in the kudos channel>`);
  context.push(THREAD_GIF_HINT);
  blocks.push({ type: "context", elements: context.map((text) => ({ type: "mrkdwn", text })) });
  return { text: headline, blocks };
}
