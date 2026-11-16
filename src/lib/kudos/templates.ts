import type { MessageTemplate } from "@/lib/domain/types";

/** The longest kudos message the form takes (Slack's plain_text_input max_length). */
export const MAX_MESSAGE_LENGTH = 1000;

/** Label (button text) and message limits for a template, checked on the admin page. */
export const MAX_TEMPLATE_LABEL_LENGTH = 40;
export const MAX_TEMPLATE_TEXT_LENGTH = MAX_MESSAGE_LENGTH;
export const MAX_TEMPLATE_EMOJI_LENGTH = 16;

/**
 * Cut `text` to `max` UTF-16 units without leaving half of a surrogate pair (an emoji cut in
 * two). Under the limit, it's returned unchanged.
 */
export function capText(text: string, max = MAX_MESSAGE_LENGTH): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** Same text for the rule's purposes: Slack may hand back the box with its ends trimmed. */
const same = (a: string, b: string) => a.replace(/\r\n/g, "\n").trim() === b.replace(/\r\n/g, "\n").trim();

/**
 * The prefill rule, shared by every place that offers templates (today: Slack's "Give kudos"
 * form). Given what's in the message box now, the text of the template the person clicked last
 * (null if none) and the text of the one they just clicked:
 *
 * - The box is empty, or still holds the last template unedited: it's replaced by the new one.
 * - They wrote their own words: those are never thrown away; the template goes after them,
 *   separated by a blank line.
 * - The template they clicked is already in the box, unchanged: nothing changes.
 *
 * The result never goes past MAX_MESSAGE_LENGTH (and never splits an emoji).
 */
export function applyTemplate({ current, lastInserted, template }: { current: string; lastInserted: string | null; template: string }): string {
  const text = template.trim();
  if (!text) return current;
  if (current.trim() === "" || (lastInserted !== null && same(current, lastInserted))) return capText(text);
  if (current.replace(/\r\n/g, "\n").trimEnd().endsWith(text.replace(/\r\n/g, "\n"))) return current;
  return capText(`${current.trimEnd()}\n\n${text}`);
}

/** Templates that can be offered: on, with some text to put in the box. Keeps the store's order. */
export function offeredTemplates(templates: MessageTemplate[]): MessageTemplate[] {
  return templates.filter((t) => t.isActive && t.templateText.trim() !== "");
}
