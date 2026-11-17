import "server-only";
import { redirect } from "next/navigation";
import { getUserStore } from "@/lib/data";
import type { KudosRole } from "@/lib/domain/types";
import { authorizeAdmin, canManageGiving, type AdminDecision, type AdminUser, type SessionUser } from "./authorize";
import { getSessionUser } from "./session";
import { roleForEmail } from "./super-admin";

export class NotAdminError extends Error {
  constructor(readonly reason: string) {
    super(`Admin access required (${reason})`);
    this.name = "NotAdminError";
  }
}

/**
 * The admin decision for `user`: an allowlisted email (an owner), or else their Kudos role (admin
 * or super admin, from their person row, read through their own RLS-scoped store). The role is
 * only looked up for someone who passed every other check (signed in with Google, verified email);
 * a lookup that fails counts as "member" (fail closed).
 */
async function adminDecision(user: SessionUser | null): Promise<AdminDecision> {
  const decision = authorizeAdmin(user);
  if (decision.ok || decision.reason !== "not_allowlisted" || !user?.email) return decision;
  let role: KudosRole = "member";
  try {
    role = await roleForEmail(await getUserStore(), user.email);
  } catch (error) {
    console.error("Couldn't check their Kudos role; treating them as not an admin:", error instanceof Error ? error.message : error);
  }
  return authorizeAdmin(user, { role });
}

/** Whether the signed-in user may use Kudos admin (for showing the Admin link and admin-only details). */
export async function isAdminUser(user: SessionUser | null): Promise<boolean> {
  return (await adminDecision(user)).ok;
}

/**
 * For admin pages: signed-out users go to sign-in, signed-in non-admins to /not-allowed.
 * Call it at the top of every admin page (not only the layout) so nothing renders first.
 * The result's `access` says whether they may change limits, roles and the giving mode
 * (canManageGiving()); regular admins see those read-only.
 */
export async function requireAdminPage(next = "/admin"): Promise<AdminUser> {
  const decision = await adminDecision(await getSessionUser());
  if (decision.ok) return decision.user;
  if (decision.reason === "signed_out") redirect(`/login?next=${encodeURIComponent(next)}`);
  redirect("/not-allowed");
}

/** For admin server actions and API routes: throws unless the caller is an admin (owner, admin or super admin). */
export async function assertAdmin(): Promise<AdminUser> {
  const decision = await adminDecision(await getSessionUser());
  if (!decision.ok) throw new NotAdminError(decision.reason);
  return decision.user;
}

/**
 * For the server actions that change point limits, resets, roles or the giving mode: throws
 * unless the caller is an owner or a super admin (a regular admin gets "not_super_admin"). The
 * database checks the same (is_super_admin_user()); never trust what the page showed.
 */
export async function assertSuperAdmin(): Promise<AdminUser> {
  const user = await assertAdmin();
  if (!canManageGiving(user)) throw new NotAdminError("not_super_admin");
  return user;
}

/** For any signed-in page. A sign-in that isn't Google (never offered here) goes to /not-allowed. */
export async function requireUserPage(next = "/") {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (user.signInMethod === "other") redirect("/not-allowed");
  return user;
}
