import { isAdminEmail } from "./allowlist";

export interface SessionUser {
  id: string;
  email: string | null;
  /** Supabase sets this once the identity provider (Google) has verified the email. */
  emailVerified: boolean;
}

export type AdminDecision =
  | { ok: true; user: SessionUser & { email: string } }
  | { ok: false; reason: "signed_out" | "unverified_email" | "not_allowlisted" };

/** Pure admin check used by every admin page, server action and API route. */
export function authorizeAdmin(user: SessionUser | null): AdminDecision {
  if (!user) return { ok: false, reason: "signed_out" };
  if (!user.email || !user.emailVerified) return { ok: false, reason: "unverified_email" };
  if (!isAdminEmail(user.email)) return { ok: false, reason: "not_allowlisted" };
  return { ok: true, user: { ...user, email: user.email } };
}
