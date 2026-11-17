import type { KudosRole } from "@/lib/domain/types";
import { isAdminEmail } from "./allowlist";

export interface SessionUser {
  id: string;
  email: string | null;
  /** Supabase sets this once the identity provider (Google) has verified the email. */
  emailVerified: boolean;
  /**
   * How a real Supabase session signed in: "google", or "other" (e.g. an email sign-up, if that
   * were ever left on). Only Google counts. Unset for the demo and staging open-access stand-ins.
   */
  signInMethod?: "google" | "other";
}

/**
 * How someone is a Kudos admin. owner: an email on the allowlist (admin_allowlist), with super
 * admin permissions (but not unlimited giving, which follows their own person row). super_admin
 * and admin: their role in Admin > People.
 */
export type AdminAccess = "owner" | "super_admin" | "admin";

export type AdminUser = SessionUser & { email: string; access: AdminAccess };

export type AdminDecision =
  | { ok: true; user: AdminUser }
  | { ok: false; reason: "signed_out" | "unverified_email" | "not_google" | "not_allowlisted" };

/** Owners and super admins: the only ones who change point limits, roles and the giving mode. */
export function canManageGiving(user: Pick<AdminUser, "access">): boolean {
  return user.access === "owner" || user.access === "super_admin";
}

/** Whether a Supabase user signed in with Google (their first provider, or a linked Google identity). */
export function signedInWithGoogle(user: {
  app_metadata?: { provider?: string; providers?: string[] } | null;
  identities?: { provider?: string }[] | null;
}): boolean {
  const meta = user.app_metadata ?? {};
  return meta.provider === "google" || Boolean(meta.providers?.includes("google")) || Boolean(user.identities?.some((i) => i.provider === "google"));
}

/**
 * Pure admin check used by every admin page, server action and API route. `role`: the Kudos role
 * of the teammate the signed-in email belongs to (looked up on the server by guards.ts, only for
 * someone not on the allowlist; is_admin() in Postgres has the same rule).
 */
export function authorizeAdmin(user: SessionUser | null, options: { role?: KudosRole } = {}): AdminDecision {
  if (!user) return { ok: false, reason: "signed_out" };
  if (!user.email || !user.emailVerified) return { ok: false, reason: "unverified_email" };
  // Admin access is Google sign-in only, whatever else Supabase Auth allows.
  if (user.signInMethod === "other") return { ok: false, reason: "not_google" };
  const access: AdminAccess | null = isAdminEmail(user.email)
    ? "owner"
    : options.role === "super_admin"
      ? "super_admin"
      : options.role === "admin"
        ? "admin"
        : null;
  if (!access) return { ok: false, reason: "not_allowlisted" };
  return { ok: true, user: { ...user, email: user.email, access } };
}
