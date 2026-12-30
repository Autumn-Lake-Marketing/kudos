/**
 * A prize description's format (plain text in `prizes.description`, no schema change): paragraphs
 * are separated by a blank line, and lines starting with "- " are a bullet list (the gift's
 * highlights). It is always shown as text, never as HTML or markdown; a single line break inside a
 * paragraph stays a line break (white-space: pre-line). Search still matches the whole text.
 */

/** prizes.description's limit. */
export const MAX_DESCRIPTION_LENGTH = 2000;

export type DescriptionBlock = { kind: "paragraph"; text: string } | { kind: "list"; items: string[] };

const BULLET = /^\s*-\s+(.*\S)\s*$/;

/** The description as paragraphs and bullet lists, in order. Empty text = no blocks. */
export function parseDescription(text: string): DescriptionBlock[] {
  const blocks: DescriptionBlock[] = [];
  for (const chunk of text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    let lines: string[] = [];
    let items: string[] = [];
    const flushText = () => {
      const joined = lines.join("\n").trim();
      if (joined) blocks.push({ kind: "paragraph", text: joined });
      lines = [];
    };
    const flushList = () => {
      if (items.length > 0) blocks.push({ kind: "list", items });
      items = [];
    };
    for (const line of chunk.split("\n")) {
      const bullet = BULLET.exec(line);
      if (bullet) {
        flushText();
        items.push(bullet[1]!);
      } else if (line.trim()) {
        flushList();
        lines.push(line.trimEnd());
      }
    }
    flushText();
    flushList();
  }
  return blocks;
}

/** At most `max` characters, never cutting an emoji or other pair in half. */
function clipText(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max).join("").trimEnd();
}

/**
 * The stored description for a text and its highlights: the text, a blank line, then one "- "
 * line per highlight. Kept within 2000 characters: highlights that don't fit are left off (from
 * the last one), and text over the limit is cut.
 */
export function formatDescription(text: string, highlights: readonly string[] = []): string {
  const body = clipText(
    text
      .replace(/\r\n?/g, "\n")
      .split(/\n[ \t]*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .join("\n\n"),
    MAX_DESCRIPTION_LENGTH,
  );
  const lines = highlights.map((h) => h.replace(/\s+/g, " ").trim()).filter(Boolean).map((h) => `- ${h}`);
  let out = body;
  for (const [i, line] of lines.entries()) {
    const next = !out ? line : `${out}${i === 0 ? "\n\n" : "\n"}${line}`;
    if ([...next].length > MAX_DESCRIPTION_LENGTH) break;
    out = next;
  }
  return out;
}
