import "server-only";
import { isDemoMode, demoUserEmail } from "@/lib/demo";
import { createUserSupabase } from "@/lib/supabase/server";
import type { SessionUser } from "./authorize";

/** The signed-in user, verified against Supabase Auth (not just the cookie). */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (isDemoMode()) {
    return { id: "demo-user", email: demoUserEmail(), emailVerified: true };
  }
  const supabase = await createUserSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return {
    id: data.user.id,
    email: data.user.email ?? null,
    emailVerified: Boolean(data.user.email_confirmed_at),
  };
}
