import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getUserStore } from "@/lib/data";
import type { KudosRole } from "@/lib/domain/types";
import {
  authorizeAdmin,
  authorizeFulfilment,
  canManageGiving,
  type AdminDecision,
  type AdminLookup,
  type AdminUser,
  type FulfilmentAccess,
  type FulfilmentDecision,
  type FulfilmentUser,
  type SessionUser,
} from "./authorize";
import { isOwnerEmail } from "./owners";
import { getSessionState, getSessionUser } from "./session";
import { roleForEmail } from "./super-admin";

export class NotAdminError extends Error {
  constructor(readonly reason: string) {
    super(`Admin access required (${reason})`);
    this.name = "NotAdminError";
  }
}

/**
 * The admin decision for `user`: an email in admin_allowlist (an owner: getOwnerEmails(), the
 * service role, once per request), or else their Kudos role (admin or super admin, from their
 * person row, read through their own RLS-scoped store). Both are only looked up for someone who
 * passed every other check (a Slack sign-in that passed the Kudos gate, verified email); a lookup
 * that fails counts as "not an owner" / "member" (fail closed).
 */
async function adminDecision(user: SessionUser | null): Promise<AdminDecision> {
  const decision = authorizeAdmin(user);
  if (decision.ok || decision.reason !== "not_allowlisted" || !user?.email) return decision;
  return authorizeAdmin(user, await adminLookup(user.email));
}

/** Whether the email is an owner's, and its counted role (read at the same time; each fails closed). */
async function adminLookup(email: string): Promise<AdminLookup> {
  const [owner, role] = await Promise.all([isOwnerEmail(email), sessionRole(email)]);
  return { owner, role };
}

/**
 * The signed-in email's counted Kudos role (roleForEmail(), through their own store), read once per
 * request (the page's own check and the sidebar share it). A lookup that fails counts as "member"
 * (fail closed).
 */
const sessionRole = cache(async (email: string): Promise<KudosRole> => {
  try {
    return await roleForEmail(await getUserStore(), email);
  } catch (error) {
    console.error("Couldn't check their Kudos role; treating them as not an admin:", error instanceof Error ? error.message : error);
    return "member";
  }
});

/** The same as adminDecision(), also letting a rewards manager through (authorizeFulfilment()). */
async function fulfilmentDecision(user: SessionUser | null): Promise<FulfilmentDecision> {
  const decision = authorizeFulfilment(user);
  if (decision.ok || decision.reason !== "not_allowlisted" || !user?.email) return decision;
  return authorizeFulfilment(user, await adminLookup(user.email));
}

/** Whether the signed-in user may use Kudos admin (for showing the Admin link and admin-only details). */
export async function isAdminUser(user: SessionUser | null): Promise<boolean> {
  return (await adminDecision(user)).ok;
}

/** Where a page sends a session the Kudos gate refuses: a route that signs it out, then /not-allowed. */
export const REFUSED_PATH = "/auth/refused";

/** Where a signed-in teammate who isn't an admin is sent from admin pages (they stay signed in). */
export const ADMINS_ONLY_PATH = "/not-allowed?reason=admin";

/** A session the gate refuses goes to be signed out (REFUSED_PATH). */
async function redirectIfRefused(): Promise<void> {
  if ((await getSessionState()).kind === "refused") redirect(REFUSED_PATH);
}

/**
 * For admin pages: signed-out users go to sign-in, a session the Kudos gate refuses is signed out
 * (REFUSED_PATH), signed-in teammates who aren't admins go to /not-allowed?reason=admin.
 * Call it at the top of every admin page (not only the layout) so nothing renders first.
 * The result's `access` says whether they may change limits, roles and the giving mode
 * (canManageGiving()); regular admins see those read-only.
 */
export async function requireAdminPage(next = "/admin"): Promise<AdminUser> {
  const decision = await adminDecision(await getSessionUser());
  if (decision.ok) return decision.user;
  await redirectIfRefused();
  if (decision.reason === "signed_out") redirect(`/login?next=${encodeURIComponent(next)}`);
  redirect(ADMINS_ONLY_PATH);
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

/**
 * How the signed-in user may handle reward requests: their admin access, "rewards_manager", or
 * null (a member, signed out, refused). For the sidebar; never throws (a failure is null).
 */
export async function fulfilmentAccess(user?: SessionUser): Promise<FulfilmentAccess | null> {
  try {
    const decision = await fulfilmentDecision(user ?? await getSessionUser());
    return decision.ok ? decision.user.access : null;
  } catch {
    return null;
  }
}

/**
 * For the request pages and the Order queue only (Overview, Requests and a request, Approvals,
 * Order queue): requireAdminPage(), also letting a rewards manager in. Every other admin page keeps
 * requireAdminPage(), which sends a rewards manager to /not-allowed?reason=admin.
 */
export async function requireFulfilmentPage(next = "/admin/redemptions"): Promise<FulfilmentUser> {
  const decision = await fulfilmentDecision(await getSessionUser());
  if (decision.ok) return decision.user;
  await redirectIfRefused();
  if (decision.reason === "signed_out") redirect(`/login?next=${encodeURIComponent(next)}`);
  redirect(ADMINS_ONLY_PATH);
}

/**
 * For the request and Order queue actions and the requests CSV only: assertAdmin(), also letting a
 * rewards manager through (the actions write through the service-role functions after this).
 */
export async function assertFulfilment(): Promise<FulfilmentUser> {
  const decision = await fulfilmentDecision(await getSessionUser());
  if (!decision.ok) throw new NotAdminError(decision.reason);
  return decision.user;
}

/**
 * For any signed-in page: signed-out visitors go to sign-in; a session the Kudos gate refuses
 * (not Slack, another workspace, not on the team) is signed out and shown /not-allowed.
 */
export async function requireUserPage(next = "/") {
  const user = await getSessionUser();
  if (user && user.signInMethod !== "other") return user;
  await redirectIfRefused();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  redirect(REFUSED_PATH);
}
