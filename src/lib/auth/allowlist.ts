import type { KudosStore } from "@/lib/data/store";

/**
 * Owners: the emails in the `admin_allowlist` table, the one list of owners. An owner has super
 * admin permissions (AdminAccess "owner"); is_admin() and is_super_admin_user() in Postgres read the
 * same table. No email lives in the code: the table is changed only by hand in the database (never
 * through the app, and never by a migration, which would put an address in the repo), and a fresh
 * database seeds three `owner-…@example.com` placeholders. The app reads it on the server only: getOwnerEmails() (owners.ts, the service role,
 * once per request) or readOwnerEmails() with a store it already has. Both fail closed: when the
 * table can't be read, nobody is an owner (roles keep working).
 *
 * This file stays free of server-only imports (the open-access check in src/proxy.ts uses
 * normalizeEmail()).
 */

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The owners' emails, normalised (normalizeEmail()). */
export type OwnerEmails = ReadonlySet<string>;

/** Nobody is an owner (the table is empty or couldn't be read). */
export const NO_OWNERS: OwnerEmails = new Set<string>();

/**
 * The owners from the table's rows, compared the way is_admin() compares them: lowercase (the
 * column is lowercase already), never trimmed. A row with stray spaces (or an empty one) matches
 * nobody, here or in the database, so it isn't kept: it doesn't count as an owner anywhere, the
 * last-super-admin guard's count included.
 */
export function ownerEmailSet(emails: Iterable<string | null | undefined>): OwnerEmails {
  const out = new Set<string>();
  for (const email of emails) if (typeof email === "string" && email !== "" && email === email.trim()) out.add(email.toLowerCase());
  return out;
}

/** Whether `email` (a sign-in's or a person's: case and spaces ignored) is an owner's: an exact row match. */
export function isOwner(owners: OwnerEmails, email: string | null | undefined): boolean {
  if (!email) return false;
  const normal = normalizeEmail(email);
  return normal !== "" && owners.has(normal);
}

/** An error for the log with every email-like word blanked (the log never carries an address). */
function logSafe(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : typeof error;
  return text.replace(/[^\s@'"<>(),;:]+@[^\s@'"<>(),;:]+/g, "[email]");
}

/**
 * The owners, read with `load` (the store's listOwnerEmails()): fail closed, so when the read fails
 * nobody is an owner, with one error in the log (never an email).
 */
export async function readOwnerEmails(load: () => Promise<readonly string[]> | readonly string[]): Promise<OwnerEmails> {
  try {
    return ownerEmailSet(await load());
  } catch (error) {
    console.error(`Couldn't read the owner list (admin_allowlist); nobody counts as an owner for now: ${logSafe(error)}`);
    return NO_OWNERS;
  }
}

/** readOwnerEmails() from a store (Slack handlers, notifications, the in-memory store's callers). */
export function ownersFrom(store: Pick<KudosStore, "listOwnerEmails">): Promise<OwnerEmails> {
  return readOwnerEmails(() => store.listOwnerEmails());
}
