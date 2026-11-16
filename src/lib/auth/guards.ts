import "server-only";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "./authorize";
import { getSessionUser } from "./session";

export class NotAdminError extends Error {
  constructor(readonly reason: string) {
    super(`Admin access required (${reason})`);
    this.name = "NotAdminError";
  }
}

/**
 * For admin pages: signed-out users go to sign-in, signed-in non-admins to /not-allowed.
 * Call it at the top of every admin page (not only the layout) so nothing renders first.
 */
export async function requireAdminPage(next = "/admin") {
  const decision = authorizeAdmin(await getSessionUser());
  if (decision.ok) return decision.user;
  if (decision.reason === "signed_out") redirect(`/login?next=${encodeURIComponent(next)}`);
  redirect("/not-allowed");
}

/** For admin server actions and API routes: throws unless the caller is an allowlisted admin. */
export async function assertAdmin() {
  const decision = authorizeAdmin(await getSessionUser());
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
