import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/lib/auth/fulfilment-paths";
import { isPublicPath, isRouteHandlerPath } from "@/lib/auth/public-paths";
import { isDemoMode } from "@/lib/demo";
import { isOpenAccess } from "@/lib/open-access";

/**
 * Keeps the Supabase auth cookie fresh on page requests (Server Components can't write cookies),
 * and sends a signed-out visitor of any page that isn't public (isPublicPath()) to
 * /login?next=<where they were going>; route handlers answer for themselves
 * (isRouteHandlerPath()). Authorization itself happens server-side in each page / action / route
 * (the Kudos gate, roles); this is only the first stop. Demo mode and staging open access have no
 * sign-in, so nobody is redirected there.
 *
 * It also tells the server which path is being rendered (PATH_HEADER, always overwritten, so a
 * visitor can't choose it): the admin layout lets a rewards manager through only on the request
 * pages and the Order queue (isFulfilmentPath()); each page's own guard stays the real check.
 */
export async function proxy(request: NextRequest) {
  request.headers.set(PATH_HEADER, request.nextUrl.pathname);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet, headers) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  if (data.user || !needsSignIn(request)) return response;

  const login = new URL("/login", request.nextUrl.origin);
  login.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  const redirect = NextResponse.redirect(login);
  // Keep whatever the refresh above set or cleared (e.g. an expired session's cookies).
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

/**
 * A page visit (GET / HEAD) to a path that isn't public, with sign-in on. Server actions and other
 * POSTs, and route handlers (admin downloads answer 403), go on to their own checks, which refuse
 * a signed-out caller.
 */
function needsSignIn(request: NextRequest): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname) || isRouteHandlerPath(pathname)) return false;
  return !isDemoMode() && !isOpenAccess();
}

export const config = {
  // Skip static assets (the store shows dozens of bundled photos) and the machine-to-machine endpoints (Slack, cron, the card pictures Slack
  // fetches, the Kudos Coach bot's MCP server: each checks its caller itself).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|prize-photos/|api/slack|api/cron|api/cards|api/mcp).*)"],
};
