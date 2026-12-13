import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/redirect";
import { gateSession, type SessionState } from "@/lib/auth/session";
import { notAllowedPath } from "@/lib/auth/slack-gate";
import { createUserSupabase } from "@/lib/supabase/server";

/**
 * Slack -> Supabase -> here with a one-time code, exchanged for a session cookie. The Kudos gate
 * runs right away (a Slack sign-in, verified email, our workspace, on the team): anyone it refuses
 * is signed out again and shown "You're not on the Kudos team".
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));
  if (!code) return NextResponse.redirect(new URL("/login?error=missing_code", origin));

  const supabase = await createUserSupabase();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) return NextResponse.redirect(new URL("/login?error=exchange", origin));

  let state: SessionState;
  try {
    state = await gateSession(supabase, data.user);
  } catch (error) {
    // The directory or Slack didn't answer: no session is kept, they can simply try again.
    console.error("Sign-in couldn't run the Kudos check:", error instanceof Error ? error.name : typeof error);
    await supabase.auth.signOut({ scope: "local" });
    return NextResponse.redirect(new URL("/login?error=check", origin));
  }
  if (state.kind !== "ok") {
    // This browser's session only: a refused account has no other session that passes anyway.
    await supabase.auth.signOut({ scope: "local" });
    return NextResponse.redirect(new URL(state.kind === "refused" ? notAllowedPath(state.reason) : "/not-allowed", origin));
  }
  return NextResponse.redirect(new URL(next, origin));
}
