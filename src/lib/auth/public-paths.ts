/**
 * Paths that work with no sign-in: the proxy never sends their visitors to /login (src/proxy.ts).
 * Everything else needs a session; the page, action or route still checks who it is (the server
 * guards are the source of truth, this only saves a signed-out visitor a trip).
 *
 * - sign-in itself: /login, /auth/* (callback, sign-out, refused), /not-allowed
 * - QR recognition for visitors: /q/<token> and its picker /api/qr/<token>/people (Turnstile, a
 *   signed form token and rate limits; internal codes still ask for a teammate's sign-in)
 * - an order's status page, /track/<token>: the unguessable token is the only way in, and it shows a
 *   first name, the item, the stage dates and the carrier's link (src/lib/premium/status-link.ts)
 * - machine-to-machine: /api/slack/* (Slack's signature), /api/cron/* (CRON_SECRET), /api/cards/*
 *   (the card pictures Slack fetches, by an unguessable token), /api/mcp (the Kudos Coach bot's
 *   own bearer token)
 * - static files: Next's own (/_next/*), the tab icon and the files in /public (the built-in card
 *   art, the prize placeholders, the bundled gift photos in /prize-photos and the GIF art in
 *   /kudos-gifs, which Slack loads with no session)
 */
const PUBLIC_PREFIXES = [
  "/login",
  "/auth",
  "/not-allowed",
  "/q",
  "/api/qr",
  "/track",
  "/api/slack",
  "/api/cron",
  "/api/cards",
  "/api/mcp",
  "/_next",
  "/kudos-types",
  "/kudos-gifs",
  "/prize-placeholders",
  "/prize-photos",
] as const;

const PUBLIC_FILES = new Set(["/favicon.ico", "/icon.svg", "/robots.txt"]);

/** Whether `pathname` (a URL path, as the proxy sees it) is open to signed-out visitors. */
export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_FILES.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Route handlers outside /api that answer a signed-out caller themselves (403, or 404 for the QR
 * images) instead of being sent to sign-in: the admin downloads. Like everything under /api, the
 * proxy passes them on. test/slack-signin/proxy.test.ts checks every route.ts in src/app is public
 * or listed here.
 */
const ROUTE_HANDLERS = [/^\/admin\/export(\/[^/]+)?$/, /^\/admin\/surveys\/[^/]+\/export$/, /^\/admin\/recognition\/qr-codes\/[^/]+\/qr\.(png|svg)$/];

/** Whether `pathname` is a route handler that checks its caller itself (never redirected to /login). */
export function isRouteHandlerPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/") || ROUTE_HANDLERS.some((pattern) => pattern.test(pathname));
}
