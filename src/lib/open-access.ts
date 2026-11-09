import { ADMIN_EMAILS, normalizeEmail } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";

/**
 * Staging open access lets anyone use the app without signing in: a visitor with no real
 * session is treated as KUDOS_OPEN_ACCESS_EMAIL (an admin by default) on the real Supabase
 * data. Unlike demo mode it works on Vercel, so it must never be turned on for production.
 */
export function isOpenAccess(): boolean {
  return process.env.KUDOS_OPEN_ACCESS === "1";
}

/** Avi's work email, the first admin; taken from the allowlist so it stays in one place. */
export const DEFAULT_OPEN_ACCESS_EMAIL = ADMIN_EMAILS[0]!;

export const OPEN_ACCESS_BANNER = "Staging: open access, no login";

/** Not a Supabase user id (those are UUIDs), so the stand-in can't be mistaken for a real user. */
export const OPEN_ACCESS_USER_ID = "open-access";

export function openAccessEmail(): string {
  return normalizeEmail(process.env.KUDOS_OPEN_ACCESS_EMAIL?.trim() || DEFAULT_OPEN_ACCESS_EMAIL);
}

export function openAccessUser(): SessionUser {
  return { id: OPEN_ACCESS_USER_ID, email: openAccessEmail(), emailVerified: true };
}

export function isOpenAccessUser(user: SessionUser | null): boolean {
  return user?.id === OPEN_ACCESS_USER_ID;
}
