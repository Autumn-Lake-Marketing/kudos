import type { KudosRole } from "@/lib/domain/types";

export interface SessionUser {
  id: string;
  email: string | null;
  /** Slack verified the email and Supabase confirmed it (the Kudos gate checks both). */
  emailVerified: boolean;
  /**
   * How a real Supabase session signed in: "slack" (a Slack sign-in that passed the Kudos gate,
   * slack-gate.ts), or "other". Only Slack counts. Unset for the demo and staging open-access
   * stand-ins.
   */
  signInMethod?: "slack" | "other";
  /** The Slack user id of the sign-in (real Slack sessions only). */
  slackUserId?: string;
}

/**
 * How someone is a Kudos admin. owner: an email in the admin_allowlist table (allowlist.ts), with
 * super admin permissions (but not unlimited giving, which follows their own person row).
 * super_admin and admin: their role in Admin > People.
 */
export type AdminAccess = "owner" | "super_admin" | "admin";

export type AdminUser = SessionUser & { email: string; access: AdminAccess };

/**
 * Who may handle reward requests and the Order queue: any admin (AdminAccess), or a rewards
 * manager (that role in Admin > People; nothing else in Kudos admin).
 */
export type FulfilmentAccess = AdminAccess | "rewards_manager";

export type FulfilmentUser = SessionUser & { email: string; access: FulfilmentAccess };

export type AdminDecision =
  | { ok: true; user: AdminUser }
  | { ok: false; reason: "signed_out" | "unverified_email" | "not_slack" | "not_allowlisted" };

export type FulfilmentDecision = { ok: true; user: FulfilmentUser } | { ok: false; reason: Exclude<AdminDecision, { ok: true }>["reason"] };

/** Owners and super admins: the only ones who change point limits, roles and the giving mode. */
export function canManageGiving(user: Pick<AdminUser, "access">): boolean {
  return user.access === "owner" || user.access === "super_admin";
}

/**
 * What guards.ts looked up on the server for the signed-in email, only once every other check
 * passed. `owner`: the email is in admin_allowlist (getOwnerEmails(), fail closed). `role`: the
 * Kudos role of the teammate it belongs to. is_admin() in Postgres has the same rule.
 */
export interface AdminLookup {
  owner?: boolean;
  role?: KudosRole;
}

/**
 * Pure admin check used by every admin page, server action and API route, with what guards.ts
 * looked up (AdminLookup). Without a lookup nobody is an owner or has a role, so the result is
 * "not_allowlisted" for every signed-in teammate who passed the other checks.
 */
export function authorizeAdmin(user: SessionUser | null, options: AdminLookup = {}): AdminDecision {
  if (!user) return { ok: false, reason: "signed_out" };
  if (!user.email || !user.emailVerified) return { ok: false, reason: "unverified_email" };
  // Admin access is Slack sign-in only, whatever else Supabase Auth allows.
  if (user.signInMethod === "other") return { ok: false, reason: "not_slack" };
  const access: AdminAccess | null = options.owner === true
    ? "owner"
    : options.role === "super_admin"
      ? "super_admin"
      : options.role === "admin"
        ? "admin"
        : null;
  if (!access) return { ok: false, reason: "not_allowlisted" };
  return { ok: true, user: { ...user, email: user.email, access } };
}

/** Whether this access is an admin's (owner, super admin or admin), not only a rewards manager's. */
export function isAdminAccess(access: FulfilmentAccess | null | undefined): access is AdminAccess {
  return access === "owner" || access === "super_admin" || access === "admin";
}

/**
 * The same checks as authorizeAdmin(), for the request pages and the Order queue: an admin, or a
 * teammate whose counted role is rewards manager (is_rewards_manager() in Postgres has the same
 * rule). Never loosens authorizeAdmin(): an admin decision is used as it is.
 */
export function authorizeFulfilment(user: SessionUser | null, options: AdminLookup = {}): FulfilmentDecision {
  const admin = authorizeAdmin(user, options);
  if (admin.ok || admin.reason !== "not_allowlisted") return admin;
  if (options.role !== "rewards_manager" || !user?.email) return admin;
  return { ok: true, user: { ...user, email: user.email, access: "rewards_manager" } };
}
