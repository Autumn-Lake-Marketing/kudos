/** The longest kudos message the form takes (Slack's plain_text_input max_length). */
export const MAX_MESSAGE_LENGTH = 1000;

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
 * The prefill rule, shared by every place that puts a kudos type's prewritten message in the box
 * (today: Slack's "Give kudos" form, on picking a type and on Another wording). Given what's in
 * the message box now, the message put in last (null if none) and the one to put in now:
 *
 * - The box is empty, or still holds the last message unedited: it's replaced by the new one.
 * - They wrote their own words: those are never thrown away; the message goes after them,
 *   separated by a blank line.
 * - The message is already in the box, unchanged (the whole box, or added after their words):
 *   nothing changes.
 * - Their words, then the message put in last (still unchanged): that message is swapped for the
 *   new one, so Another wording or a new type never piles messages up after their words.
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
  // Their words, then the message put in last, unchanged: that message is swapped for the new one
  // (Another wording replaces its own words, never theirs).
  const last = lastInserted?.replace(/\r\n/g, "\n").trim();
  if (last && box.endsWith(`\n\n${last}`)) return capText(`${box.slice(0, box.length - last.length)}${text}`);
  return capText(`${current.trimEnd()}\n\n${text}`);
}
