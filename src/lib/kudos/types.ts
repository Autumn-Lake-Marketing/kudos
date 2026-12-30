/**
 * Kudos types: pure rules shared by the admin editor, the Slack form, the card image route and
 * the web feed. A type is one thing: a title and emoji (the form's dropdown), its card, fully
 * prewritten messages, GIF words and curated GIFs. The database checks the same (kudos_types
 * checks, kudos_save_type(), kudos_set_type()).
 */
import { DEFAULT_KUDOS_TYPES } from "@/lib/domain/default-types";
import type { KudosType, KudosTypePermission, Person } from "@/lib/domain/types";
import { mrkdwnToPlainText } from "@/lib/slack/mrkdwn";
import { capText, MAX_MESSAGE_LENGTH } from "./templates";

export const KUDOS_TYPE_TITLE_MAX = 40;
/** A type's messages: 1 to 5, each a whole message the form can hold. */
export const MAX_TYPE_MESSAGES = 5;
export const MAX_TYPE_MESSAGE_LENGTH = MAX_MESSAGE_LENGTH;
export const MAX_TYPE_EMOJI_LENGTH = 16;
export const MAX_GIF_KEYWORDS_LENGTH = 100;
/** Slack's limit for an option's text. */
export const MAX_OPTION_TEXT = 75;
/** The editor's help under Messages. */
export const MESSAGES_HELP = "Write the whole message: no blanks. People can edit it before sending.";
/** Shown when a message has a fill-in blank (___, […] or {…}). */
export const PLACEHOLDER_MESSAGE = "Looks like a fill-in blank. Write the full message.";
/** The editor's privacy reminder. */
export const PRIVACY_HELP = "Don't include patient or private information in a kudos.";

/** Our own preset palette (12); admins can also pick any colour. */
export const KUDOS_TYPE_COLORS: readonly { hex: string; name: string }[] = [
  { hex: "#5B45C9", name: "Violet" },
  { hex: "#2A78D6", name: "Blue" },
  { hex: "#178A6B", name: "Teal" },
  { hex: "#3F8F2F", name: "Green" },
  { hex: "#C98A00", name: "Gold" },
  { hex: "#E8A93B", name: "Honey" },
  { hex: "#E2703A", name: "Orange" },
  { hex: "#C8463B", name: "Red" },
  { hex: "#D2476B", name: "Rose" },
  { hex: "#7A3FB8", name: "Plum" },
  { hex: "#8A5A3B", name: "Brown" },
  { hex: "#4D6575", name: "Slate" },
];

export const PERMISSION_LABELS: Readonly<Record<KudosTypePermission, string>> = {
  all_members: "Everyone",
  admins_only: "Admins only",
};

/** The built-in cards (seeded by 20261125000400_kudos_types.sql; a test keeps them in sync). Our own titles and art. */
export const BUILTIN_KUDOS_TYPES: readonly { key: string; title: string; color: string; image: string; permission: KudosTypePermission }[] = [
  { key: "above-and-beyond", title: "Above and beyond", color: "#5B45C9", image: "/kudos-types/rocket.svg", permission: "all_members" },
  { key: "big-win", title: "Big win", color: "#C98A00", image: "/kudos-types/trophy.svg", permission: "all_members" },
  { key: "bright-idea", title: "Bright idea", color: "#E8A93B", image: "/kudos-types/light-bulb.svg", permission: "all_members" },
  { key: "team-spirit", title: "Team spirit", color: "#2A78D6", image: "/kudos-types/high-five.svg", permission: "all_members" },
  { key: "thank-you", title: "Thank you", color: "#D2476B", image: "/kudos-types/heart.svg", permission: "all_members" },
  { key: "coffee-on-me", title: "Coffee's on me", color: "#8A5A3B", image: "/kudos-types/coffee-cup.svg", permission: "all_members" },
  { key: "helping-hand", title: "Helping hand", color: "#178A6B", image: "/kudos-types/handshake.svg", permission: "all_members" },
  { key: "fresh-start", title: "Fresh start", color: "#E2703A", image: "/kudos-types/sunrise.svg", permission: "all_members" },
  { key: "summit", title: "Reached the top", color: "#4D6575", image: "/kudos-types/mountain.svg", permission: "all_members" },
  { key: "shining-star", title: "Shining star", color: "#7A3FB8", image: "/kudos-types/star.svg", permission: "admins_only" },
];

/**
 * The starting types as rows, with their messages (MemoryStore's defaults, the demo and tests):
 * the fifteen in DEFAULT_KUDOS_TYPES, the same ones the migrations seed.
 */
export function builtinKudosTypes(): KudosType[] {
  return DEFAULT_KUDOS_TYPES.map((t) => ({
    id: `kudos-type-${t.key}`,
    title: t.title,
    color: t.color,
    imagePath: null,
    imageUrl: t.image,
    permission: t.permission,
    isActive: true,
    sortOrder: t.sortOrder,
    builtinKey: t.key,
    createdBy: "built-in",
    emoji: t.emoji,
    gifKeywords: t.gifKeywords,
    legacyValueId: t.legacyValueId,
    messages: t.messages.map((body, i) => ({ id: `kudos-type-${t.key}-message-${i}`, body, sortOrder: i })),
  }));
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

/** White or near-black text, whichever reads better on the card colour (WCAG relative luminance). */
export function textColorFor(hex: string): "#ffffff" | "#141414" {
  if (!isHexColor(hex)) return "#ffffff";
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast with white vs with #141414 (luminance ≈ 0.007).
  return (1.05 / (lum + 0.05)) >= (lum + 0.05) / 0.057 ? "#ffffff" : "#141414";
}

/** Whether this giver may use the type: active, and an admin for admins-only cards. */
export function canUseType(type: Pick<KudosType, "isActive" | "permission">, isAdmin: boolean): boolean {
  return type.isActive && (type.permission === "all_members" || isAdmin);
}

/** The cards a giver can pick, in order. */
export function usableTypes(types: readonly KudosType[], isAdmin: boolean): KudosType[] {
  return types.filter((t) => canUseType(t, isAdmin)).sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
}

/** The dropdown's text for a type: "🤝 Teamwork", within Slack's 75 characters (never half an emoji). */
export function typeOptionLabel(type: Pick<KudosType, "emoji" | "title">): string {
  return capText(`${type.emoji.trim()} ${type.title.trim()}`.trim(), MAX_OPTION_TEXT);
}

/** A type's messages in order, as text (empty ones left out). */
export function typeMessages(type: Pick<KudosType, "messages">): string[] {
  return [...type.messages]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((m) => m.body.trim())
    .filter(Boolean);
}

/** "Another wording": the next message's index, back to the first after the last (0 when there's one or none). */
export function nextMessageIndex(current: number, count: number): number {
  if (count <= 1 || !Number.isSafeInteger(current) || current < 0 || current >= count) return 0;
  return (current + 1) % count;
}

/** A fill-in blank: three or more underscores, or something in [brackets] or {braces}. */
export function looksLikeBlank(text: string): boolean {
  return /_{3,}/.test(text) || /\[[^\]\n]*\]/.test(text) || /\{[^}\n]*\}/.test(text);
}

/**
 * A type's messages from the editor: each trimmed (line breaks kept), empty boxes left out, then
 * 1 to 5 whole messages of at most 1,000 characters with no fill-in blanks.
 */
export function checkTypeMessages(raw: readonly string[]): { ok: true; messages: string[] } | { ok: false; message: string } {
  const messages = raw.map((m) => m.replace(/\r\n?/g, "\n").trim()).filter(Boolean);
  if (messages.length === 0) return { ok: false, message: "Write at least one message." };
  if (messages.length > MAX_TYPE_MESSAGES) return { ok: false, message: `Keep it to ${MAX_TYPE_MESSAGES} messages or fewer.` };
  for (const [i, m] of messages.entries()) {
    const which = messages.length > 1 ? `Message ${i + 1}: ` : "";
    if (m.length > MAX_TYPE_MESSAGE_LENGTH) return { ok: false, message: `${which}keep it to 1,000 characters or fewer.` };
    if (looksLikeBlank(m)) return { ok: false, message: `${which}${PLACEHOLDER_MESSAGE}` };
  }
  return { ok: true, messages };
}

/** Split into whole characters (an emoji stays whole). */
const chars = (text: string) => [...text];

/**
 * The card's headline: the message's first line as plain text (Slack formatting and mentions
 * spelled out), clipped to `max` characters with "…" (never splitting an emoji).
 */
export function cardHeadline(message: string, people: Map<string, Pick<Person, "displayName">> = new Map(), max = 90): string {
  const firstLine = mrkdwnToPlainText(message, people).split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  const c = chars(firstLine);
  return c.length <= max ? firstLine : `${c.slice(0, max - 1).join("").trimEnd()}…`;
}

export interface KudosTypeInput {
  title: string;
  color: string;
  permission: KudosTypePermission;
  isActive: boolean;
  emoji: string;
  gifKeywords: string;
  /** 1–5 whole messages, in order. */
  messages: string[];
}

/** The editor's fields (title, emoji, colour, who, on/off, messages in order, GIF words), checked. */
export function parseKudosTypeForm(
  read: (name: string) => string,
  readAll: (name: string) => string[] = (name) => [read(name)],
): { ok: true; input: KudosTypeInput } | { ok: false; message: string } {
  const title = read("title").trim().replace(/\s+/g, " ");
  if (!title || chars(title).length > KUDOS_TYPE_TITLE_MAX) return { ok: false, message: `Give the type a title (up to ${KUDOS_TYPE_TITLE_MAX} characters).` };
  const emoji = read("emoji").trim();
  if (chars(emoji).length > MAX_TYPE_EMOJI_LENGTH) return { ok: false, message: "Use a single emoji." };
  const color = (read("customColor").trim() || read("color").trim()).toUpperCase();
  if (!isHexColor(color)) return { ok: false, message: "Pick a colour (like #5B45C9)." };
  const permission = read("permission");
  if (permission !== "all_members" && permission !== "admins_only") return { ok: false, message: "Pick who can use it." };
  const messages = checkTypeMessages(readAll("message"));
  if (!messages.ok) return messages;
  const gifKeywords = read("gifKeywords").trim().replace(/\s+/g, " ");
  if (chars(gifKeywords).length > MAX_GIF_KEYWORDS_LENGTH) return { ok: false, message: `Keep the GIF search words to ${MAX_GIF_KEYWORDS_LENGTH} characters or fewer.` };
  return { ok: true, input: { title, color, permission, isActive: read("isActive") === "on", emoji, gifKeywords, messages: messages.messages } };
}
