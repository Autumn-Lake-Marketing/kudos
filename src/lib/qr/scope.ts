/**
 * Who a QR code may recognize, and the picker's name search (pure). Mirrors kudos_qr_in_scope():
 * counted teammates (active, not a guest or a bot) who are everyone / in one of the code's groups /
 * one of its people. The picker answers at most 8 matches of at least 2 typed letters, as
 * `{id, displayName}` (plus the avatar for internal codes, whose users are signed in) and never
 * an email, title, Slack id or the whole list.
 */
import type { KudosGroup, Person, QrCode } from "@/lib/domain/types";

export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 60;
export const MAX_MATCHES = 8;
/** A code scoped to this many people or fewer shows them all as chips (names only). */
export const MAX_CHIPS = 20;

const counted = (p: Pick<Person, "isActive" | "isBot" | "isGuest">) => p.isActive && !p.isBot && !p.isGuest;

/** The name we show for a person on QR pages. */
export function qrName(p: Pick<Person, "displayName" | "realName">): string {
  return p.realName?.trim() || p.displayName;
}

/** Is this person someone the code may recognize? */
export function inScope(code: Pick<QrCode, "scope" | "groupIds" | "personIds">, person: Person, groups: readonly KudosGroup[]): boolean {
  if (!counted(person)) return false;
  if (code.scope === "everyone") return true;
  if (code.scope === "people") return code.personIds.includes(person.id);
  return groups.some((g) => code.groupIds.includes(g.id) && g.memberIds.includes(person.id));
}

/** Everyone the code may recognize, by name. */
export function scopedPeople(code: Pick<QrCode, "scope" | "groupIds" | "personIds">, people: readonly Person[], groups: readonly KudosGroup[]): Person[] {
  return people.filter((p) => inScope(code, p, groups)).sort((a, b) => qrName(a).localeCompare(qrName(b)));
}

/** Lowercase, accents off, punctuation as spaces. */
export function foldName(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export const MAX_QUERY_WORDS = 4;

/**
 * The typed query, cleaned; null when no word in it has 2 letters or digits ("a a" would match
 * everyone with a word starting with "a"), it has more than 4 words, or it's too long.
 */
export function pickerQuery(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_QUERY_LENGTH * 4) return null;
  const q = foldName(raw);
  const words = q.split(" ").filter(Boolean);
  if (words.length === 0 || words.length > MAX_QUERY_WORDS || [...q].length > MAX_QUERY_LENGTH) return null;
  return words.some((w) => [...w].length >= MIN_QUERY_LENGTH) ? q : null;
}

/**
 * Does the query match the start of words in the name? Every typed word has to start a word of
 * the name ("da le" finds "Dana Lee"; "ana" doesn't find "Dana"), so two letters narrow the list
 * instead of listing everyone who has them somewhere.
 */
export function nameMatches(query: string, name: string): boolean {
  const words = foldName(name).split(" ").filter(Boolean);
  return query.split(" ").filter(Boolean).every((q) => words.some((w) => w.startsWith(q)));
}

export interface PickerMatch {
  id: string;
  displayName: string;
  /** Internal codes only. */
  avatarUrl?: string | null;
}

/** The picker's answer: at most 8 people in scope whose name matches, never the person asking. */
export function searchPeople(
  people: readonly Person[],
  options: { code: Pick<QrCode, "scope" | "groupIds" | "personIds" | "mode">; groups: readonly KudosGroup[]; query: string; excludeId?: string | null },
): PickerMatch[] {
  const matches: PickerMatch[] = [];
  for (const p of scopedPeople(options.code, people, options.groups)) {
    if (p.id === options.excludeId) continue;
    if (!nameMatches(options.query, qrName(p)) && !nameMatches(options.query, p.displayName)) continue;
    matches.push(options.code.mode === "internal" ? { id: p.id, displayName: qrName(p), avatarUrl: p.avatarUrl ?? null } : { id: p.id, displayName: qrName(p) });
    if (matches.length === MAX_MATCHES) break;
  }
  return matches;
}

/** Names-only chips for a small scope (≤ 20 people, never "everyone"), or null to use the search. */
export function scopeChips(
  code: Pick<QrCode, "scope" | "groupIds" | "personIds">,
  people: readonly Person[],
  groups: readonly KudosGroup[],
  excludeId?: string | null,
): { id: string; displayName: string }[] | null {
  if (code.scope === "everyone") return null;
  const list = scopedPeople(code, people, groups).filter((p) => p.id !== excludeId);
  return list.length <= MAX_CHIPS ? list.map((p) => ({ id: p.id, displayName: qrName(p) })) : null;
}
