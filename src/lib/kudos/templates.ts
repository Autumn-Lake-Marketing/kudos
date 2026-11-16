import type { TemplateInput } from "@/lib/data/store";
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
 * - The template they clicked is already in the box, unchanged (the whole box, or added after
 *   their words): nothing changes.
 *
 * The result never goes past MAX_MESSAGE_LENGTH (and never splits an emoji).
 */
export function applyTemplate({ current, lastInserted, template }: { current: string; lastInserted: string | null; template: string }): string {
  const text = template.trim();
  if (!text) return current;
  if (current.trim() === "" || (lastInserted !== null && same(current, lastInserted))) return capText(text);
  // Already there, unchanged: the whole box, or added after their words (after a blank line).
  const box = current.replace(/\r\n/g, "\n").trimEnd();
  const added = text.replace(/\r\n/g, "\n");
  if (same(box, added) || box.endsWith(`\n\n${added}`)) return current;
  return capText(`${current.trimEnd()}\n\n${text}`);
}

/** Templates that can be offered: on, with some text to put in the box. Keeps the store's order. */
export function offeredTemplates(templates: MessageTemplate[]): MessageTemplate[] {
  return templates.filter((t) => t.isActive && t.templateText.trim() !== "");
}

/** The admin page's help text (Admin > Message templates). */
export const TEMPLATES_HELP = "These appear as buttons when someone gives kudos. Clicking one fills in the message, which they can edit.";

/** What the admin "Message templates" form sends, before it's checked. */
export interface TemplateForm {
  name: string;
  emoji: string;
  templateText: string;
  sortOrder: string;
  isActive: boolean;
}

export type TemplateCheck = { ok: true; input: TemplateInput } | { ok: false; message: string };

/** Characters as people count them (an emoji is one), like Postgres char_length(). */
const characters = (text: string) => [...text].length;

/**
 * Checks a template from the admin page. Label: the button text, 1–40 characters. Emoji:
 * optional. Message: 1–1000 (it has to fit Slack's message box, so this counts like Slack's
 * limit); line breaks are kept, the ends trimmed. Order: a whole number from 0 to 999.
 */
export function checkTemplateForm(form: TemplateForm): TemplateCheck {
  const name = form.name.trim();
  const emoji = form.emoji.trim();
  const templateText = form.templateText.replace(/\r\n?/g, "\n").trim();
  const order = form.sortOrder.trim();
  if (!name) return { ok: false, message: "Give the template a label (it's the button text)." };
  if (characters(name) > MAX_TEMPLATE_LABEL_LENGTH) return { ok: false, message: `Keep the label to ${MAX_TEMPLATE_LABEL_LENGTH} characters or fewer.` };
  if (characters(emoji) > MAX_TEMPLATE_EMOJI_LENGTH) return { ok: false, message: "Use a single emoji." };
  if (!templateText) return { ok: false, message: "Write the message the button fills in." };
  if (templateText.length > MAX_TEMPLATE_TEXT_LENGTH) return { ok: false, message: "Keep the message to 1,000 characters or fewer." };
  const sortOrder = order === "" ? 0 : Number(order);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 999) return { ok: false, message: "Use an order number from 0 to 999." };
  return { ok: true, input: { name, emoji, templateText, sortOrder, isActive: form.isActive } };
}

/** A save the database refused, in plain words (a label used twice is the likely one). */
export function templateSaveError(error: unknown, name: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/values_name_lower_key|already exists|duplicate key/i.test(message)) return `There's already a template called “${name}”. Pick another label.`;
  return `Couldn't save: ${message}`;
}
