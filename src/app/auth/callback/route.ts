import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/redirect";
import { createUserSupabase } from "@/lib/supabase/server";

/** Google -> Supabase -> here with a one-time code, exchanged for a session cookie. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));
  if (!code) return NextResponse.redirect(new URL("/login?error=missing_code", origin));

  const supabase = await createUserSupabase();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/login?error=exchange", origin));
  return NextResponse.redirect(new URL(next, origin));
}
