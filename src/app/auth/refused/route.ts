import { NextResponse, type NextRequest } from "next/server";
import { gateSession } from "@/lib/auth/session";
import { notAllowedPath } from "@/lib/auth/slack-gate";
import { isDemoMode } from "@/lib/demo";
import { isOpenAccess } from "@/lib/open-access";
import { createUserSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Pages send a session the Kudos gate refuses here (Server Components can't clear the sign-in
 * cookie): this browser's session is signed out, then "You're not on the Kudos team" (with staging
 * open access on, home, as the open-access stand-in). Only a refused session is ever signed out,
 * so a link to this can't sign out a teammate (they're sent home instead); when the directory or
 * Slack can't be read, the request fails and nobody is signed out.
 */
export async function GET(request: NextRequest) {
  const { origin } = request.nextUrl;
  const go = (path: string) => NextResponse.redirect(new URL(path, origin), { status: 303 });
  if (isDemoMode()) return go("/");

  const supabase = await createUserSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return go("/not-allowed");
  const state = await gateSession(supabase, data.user);
  if (state.kind === "ok") return go("/");
  await supabase.auth.signOut({ scope: "local" });
  if (isOpenAccess()) return go("/");
  return go(state.kind === "refused" ? notAllowedPath(state.reason) : "/not-allowed");
}
