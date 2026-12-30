import type { KudosStore } from "@/lib/data/store";
import type { KudosRole } from "@/lib/domain/types";
import { countedRole } from "@/lib/points/giving";

/**
 * The Kudos role of `email` (already verified: a Slack sign-in that passed the Kudos gate): their person row's
 * role while they're an active teammate who isn't a guest or a bot, otherwise "member". The same
 * rule as is_admin() / is_super_admin_user() in Postgres. Reads through the caller's own store,
 * so RLS lets a member see only their own person row and giving row, which is all this needs.
 */
export async function roleForEmail(store: Pick<KudosStore, "getPersonByEmail" | "getPersonGiving">, email: string | null | undefined): Promise<KudosRole> {
  if (!email?.trim()) return "member";
  const person = await store.getPersonByEmail(email);
  // Not an active teammate (or a guest or a bot): no need to read their role.
  if (!person?.email || !person.isActive || person.isGuest || person.isBot) return "member";
  return countedRole(person, await store.getPersonGiving(person.id));
}

/** Whether `email` belongs to a super admin (roleForEmail()). */
export async function isSuperAdminEmail(store: Pick<KudosStore, "getPersonByEmail" | "getPersonGiving">, email: string | null | undefined): Promise<boolean> {
  return (await roleForEmail(store, email)) === "super_admin";
}
