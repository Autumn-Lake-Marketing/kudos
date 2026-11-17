import type { KudosStore } from "@/lib/data/store";
import { isSuperAdmin } from "@/lib/points/giving";

/**
 * Whether `email` (already verified: a confirmed Google sign-in) belongs to a super admin: an
 * active teammate who isn't a guest or a bot, with the flag on. The same rule as is_admin() in
 * Postgres. Reads through the caller's own store, so RLS lets a member see only their own person
 * row and giving row, which is all this needs.
 */
export async function isSuperAdminEmail(store: Pick<KudosStore, "getPersonByEmail" | "getPersonGiving">, email: string | null | undefined): Promise<boolean> {
  if (!email?.trim()) return false;
  const person = await store.getPersonByEmail(email);
  // Not an active teammate (or a guest or a bot): no need to read the flag.
  if (!person?.email || !person.isActive || person.isGuest || person.isBot) return false;
  return isSuperAdmin(person, await store.getPersonGiving(person.id));
}
