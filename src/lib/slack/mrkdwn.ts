import type { Person } from "@/lib/domain/types";

/** Escape text for Slack mrkdwn (only &, < and > are special). */
export function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A Slack @-mention when we know the Slack user, otherwise the bold display name. */
export function mention(person: Pick<Person, "slackUserId" | "displayName">): string {
  return person.slackUserId ? `<@${person.slackUserId}>` : `*${escapeMrkdwn(person.displayName)}*`;
}

/** "a", "a and b", "a, b and c" */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Quote every line of an already-escaped mrkdwn message. */
export function quote(mrkdwn: string): string {
  return mrkdwn
    .split("\n")
    .map((line) => `>${line}`)
    .join("\n");
}

/**
 * Render a stored kudos message (Slack mrkdwn: escaped entities + <@U…> mentions) as plain
 * text for the web app. React escapes the result when rendering.
 */
export function mrkdwnToPlainText(message: string, peopleBySlackId: Map<string, Pick<Person, "displayName">>): string {
  return message
    .replace(/<@([UW][A-Z0-9]+)(?:\|([^>]+))?>/g, (_m, id: string, label?: string) => {
      const person = peopleBySlackId.get(id);
      return `@${person?.displayName ?? label ?? "someone"}`;
    })
    .replace(/<#[CG][A-Z0-9]+\|([^>]+)>/g, "#$1")
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, "$2")
    .replace(/<(https?:\/\/[^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Readable plain-text preview of Block Kit blocks (admin test mode). */
export function blocksToPlainText(blocks: Record<string, unknown>[], peopleBySlackId: Map<string, Pick<Person, "displayName">>): string {
  const lines: string[] = [];
  for (const block of blocks) {
    const text = (block.text as { text?: string } | undefined)?.text;
    if (text) lines.push(text);
    const elements = block.elements as { text?: string }[] | undefined;
    if (elements) lines.push(elements.map((e) => e.text ?? "").join("  ·  "));
  }
  return mrkdwnToPlainText(lines.join("\n\n"), peopleBySlackId)
    .replace(/:([a-z_]+):/g, (m, name: string) => EMOJI[name] ?? m)
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^>/gm, "│ ");
}

const EMOJI: Record<string, string> = {
  tada: "🎉",
  sparkles: "✨",
  trophy: "🏆",
  birthday: "🎂",
  confetti_ball: "🎊",
  thread: "🧵",
};
