import { NextResponse, type NextRequest } from "next/server";
import { isDemoMode } from "@/lib/demo";
import { createUserSupabase } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  if (!isDemoMode()) {
    const supabase = await createUserSupabase();
    await supabase.auth.signOut();
  }
  return NextResponse.redirect(new URL("/login", request.nextUrl.origin), { status: 303 });
}
