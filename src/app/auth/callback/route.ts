import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/redirect";
import { gateSession } from "@/lib/auth/session";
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

  const state = await gateSession(supabase, data.user);
  if (state.kind !== "ok") {
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL(state.kind === "refused" ? notAllowedPath(state.reason) : "/not-allowed", origin));
  }
  return NextResponse.redirect(new URL(next, origin));
}
