import "server-only";
import { redirect } from "next/navigation";
import { getUserStore } from "@/lib/data";
import { authorizeAdmin, type AdminDecision, type SessionUser } from "./authorize";
import { getSessionUser } from "./session";
import { isSuperAdminEmail } from "./super-admin";

export class NotAdminError extends Error {
  constructor(readonly reason: string) {
    super(`Admin access required (${reason})`);
    this.name = "NotAdminError";
  }
}

/**
 * The admin decision for `user`: an allowlisted email, or else a super admin (their person row's
 * flag, read through their own RLS-scoped store). The flag is only looked up for someone who
 * passed every other check (signed in with Google, verified email); a lookup that fails counts
 * as "not a super admin" (fail closed).
 */
async function adminDecision(user: SessionUser | null): Promise<AdminDecision> {
  const decision = authorizeAdmin(user);
  if (decision.ok || decision.reason !== "not_allowlisted" || !user?.email) return decision;
  let superAdmin = false;
  try {
    superAdmin = await isSuperAdminEmail(await getUserStore(), user.email);
  } catch (error) {
    console.error("Couldn't check the super admin flag; treating them as not an admin:", error instanceof Error ? error.message : error);
  }
  return authorizeAdmin(user, { superAdmin });
}

/** Whether the signed-in user may use Kudos admin (for showing the Admin link and admin-only details). */
export async function isAdminUser(user: SessionUser | null): Promise<boolean> {
  return (await adminDecision(user)).ok;
}

/**
 * For admin pages: signed-out users go to sign-in, signed-in non-admins to /not-allowed.
 * Call it at the top of every admin page (not only the layout) so nothing renders first.
 */
export async function requireAdminPage(next = "/admin") {
  const decision = await adminDecision(await getSessionUser());
  if (decision.ok) return decision.user;
  if (decision.reason === "signed_out") redirect(`/login?next=${encodeURIComponent(next)}`);
  redirect("/not-allowed");
}

/** For admin server actions and API routes: throws unless the caller is an admin (allowlisted, or a super admin). */
export async function assertAdmin() {
  const decision = await adminDecision(await getSessionUser());
  if (!decision.ok) throw new NotAdminError(decision.reason);
  return decision.user;
}

/** For any signed-in page. A sign-in that isn't Google (never offered here) goes to /not-allowed. */
export async function requireUserPage(next = "/") {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (user.signInMethod === "other") redirect("/not-allowed");
  return user;
}
