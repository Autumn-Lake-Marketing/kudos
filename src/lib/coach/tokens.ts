/**
 * Kudos Coach bot tokens: made here, shown to the admin once, stored only as a SHA-256 hash
 * (kudos_bot_tokens.token_hash) plus their first characters for display. A token is
 * "kudos_coach_" + 32 random bytes (base64url, 43 characters). The bot sends it as
 * "Authorization: Bearer <token>"; /api/mcp hashes what it gets, looks the hash up, and compares
 * it again in constant time. Never log a token, never put one in a URL.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { BotScope } from "@/lib/domain/types";

export const TOKEN_PREFIX = "kudos_coach_";
/** Random bytes in a token (256 bits). */
export const TOKEN_BYTES = 32;
/** Characters of the random part kept for display ("kudos_coach_AbCdEf…"). */
export const DISPLAY_CHARS = 6;
export const MAX_TOKEN_NAME = 60;
/** At most this many tokens that aren't revoked (a soft cap for the page). */
export const MAX_ACTIVE_TOKENS = 20;

const TOKEN_SHAPE = /^kudos_coach_[A-Za-z0-9_-]{43}$/;

export const BOT_SCOPES: readonly BotScope[] = ["read", "draft"];
export const SCOPE_LABELS: Readonly<Record<BotScope, string>> = { read: "Read", draft: "Drafts" };
export const SCOPE_HELP: Readonly<Record<BotScope, string>> = {
  read: "Read kudos activity, quiet people and teams, point budgets, upcoming dates and curated GIFs.",
  draft: "Make drafts (announcements and proposals) that wait here for an admin to approve.",
};

export interface NewToken {
  /** The token itself: show it once, never store or log it. */
  token: string;
  /** Its first characters, for display. */
  prefix: string;
  /** SHA-256, hex: the only thing stored. */
  hash: string;
}

/** A fresh token (crypto random), its display prefix and its hash. */
export function newBotToken(random: (n: number) => Buffer = randomBytes): NewToken {
  const token = `${TOKEN_PREFIX}${random(TOKEN_BYTES).toString("base64url")}`;
  return { token, prefix: tokenDisplayPrefix(token), hash: hashToken(token) };
}

/** "kudos_coach_AbCdEf": the part of a token admins see in the list. */
export function tokenDisplayPrefix(token: string): string {
  return token.slice(0, TOKEN_PREFIX.length + DISPLAY_CHARS);
}

/** SHA-256 of the token, lowercase hex. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Whether a string looks like one of our tokens (checked before any database lookup). */
export function isTokenShape(token: string): boolean {
  return TOKEN_SHAPE.test(token);
}

/**
 * The bearer token from an Authorization header, or null (missing, another scheme, or not a
 * token's shape). Never echoes what it got.
 */
export function bearerToken(header: string | null): string | null {
  if (!header) return null;
  const m = /^Bearer[ ]+(\S+)[ ]*$/i.exec(header);
  if (!m) return null;
  return isTokenShape(m[1]!) ? m[1]! : null;
}

/** Two hex hashes compared in constant time (false for anything that isn't 64 hex characters). */
export function sameHash(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** The scopes ticked on the form, in a fixed order (the table allows {read}, {draft}, {read,draft}). */
export function parseScopes(values: readonly unknown[]): BotScope[] {
  return BOT_SCOPES.filter((s) => values.includes(s));
}

/** Why a new token's name or scopes would be refused, or null. */
export function tokenProblem(input: { name: string; scopes: readonly BotScope[] }): string | null {
  const name = input.name.trim();
  const length = [...name].length;
  if (length < 1 || length > MAX_TOKEN_NAME) return `Give the bot a name (up to ${MAX_TOKEN_NAME} characters)`;
  if (/[\u0000-\u001F\u007F]/.test(name)) return "The name can't have control characters";
  if (input.scopes.length === 0) return "Pick what the bot may do: Read, Drafts or both";
  return null;
}

/** "Read, Drafts". */
export function scopesText(scopes: readonly BotScope[]): string {
  return BOT_SCOPES.filter((s) => scopes.includes(s)).map((s) => SCOPE_LABELS[s]).join(", ") || "None";
}
