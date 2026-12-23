import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { testSignIn, type CookieToSet } from "@/lib/auth/test-sign-in";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { requireEnv, supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";
import { createServiceSupabase } from "@/lib/supabase/service";
import { TEST_SECRET_HEADER, testModeEnv } from "@/lib/test-mode";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });

/**
 * Test sign-in for the browser tests only (src/lib/test-mode.ts): a 404 unless test mode is on, the
 * host is local and the request carries the secret. Signs a seeded test teammate in to the local
 * Supabase with a real session (an admin magic link, verified here; nothing is emailed), so the
 * normal Supabase cookies carry it from then on.
 */
export async function POST(request: NextRequest) {
  const outcome = await testSignIn(
    testModeEnv(),
    { host: request.headers.get("host"), forwardedHost: request.headers.get("x-forwarded-host"), secret: request.headers.get(TEST_SECRET_HEADER) },
    () => request.json(),
    {
      findPerson: (email) => new SupabaseStore(createServiceSupabase()).getPersonByEmail(email),
      signIn: async (email) => {
        const admin = createServiceSupabase();
        const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
        const tokenHash = link.data?.properties?.hashed_token;
        if (link.error || !tokenHash) return { ok: false, error: `Couldn't make a sign-in link (${link.error?.code ?? "no token"}).` };
        const cookies: CookieToSet[] = [];
        const supabase = createServerClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL", supabaseUrl()), requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", supabaseAnonKey()), {
          cookies: {
            getAll: () => [],
            setAll: (toSet) => {
              for (const { name, value, options } of toSet) cookies.push({ name, value, options: { ...options } });
            },
          },
        });
        const verified = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
        if (verified.error || !verified.data.session) return { ok: false, error: `Couldn't sign in (${verified.error?.code ?? "no session"}).` };
        return { ok: true, cookies };
      },
    },
  );
  if (outcome.status === 404) return notFound();
  if (outcome.status !== 200) return NextResponse.json({ ok: false, error: outcome.error }, { status: outcome.status, headers: { "cache-control": "no-store" } });
  const response = NextResponse.json({ ok: true, user: outcome.user, email: outcome.email }, { headers: { "cache-control": "no-store" } });
  for (const { name, value, options } of outcome.cookies) response.cookies.set(name, value, options);
  return response;
}

/** Every other way in is a 404 too (nothing here exists outside test mode). */
export function GET() {
  return notFound();
}
