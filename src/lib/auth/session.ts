import "server-only";
import { isDemoMode, demoUserEmail } from "@/lib/demo";
import { isOpenAccess, openAccessUser } from "@/lib/open-access";
import { createUserSupabase } from "@/lib/supabase/server";
import { signedInWithGoogle, type SessionUser } from "./authorize";

/**
 * The signed-in user, verified against Supabase Auth (not just the cookie). With staging open
 * access on, a visitor without a real session gets the open-access stand-in instead of null.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (isDemoMode()) {
    return { id: "demo-user", email: demoUserEmail(), emailVerified: true };
  }
  const supabase = await createUserSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return isOpenAccess() ? openAccessUser() : null;
  return {
    id: data.user.id,
    email: data.user.email ?? null,
    emailVerified: Boolean(data.user.email_confirmed_at),
    signInMethod: signedInWithGoogle(data.user) ? "google" : "other",
  };
}
