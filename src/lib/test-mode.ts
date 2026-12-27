import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Test mode: the browser tests (Playwright, `npm run e2e`) on a throwaway local Supabase, in CI and
 * on a developer's machine only. It is two things and nothing else:
 *
 * - Test sign-in: `POST /api/test-auth/sign-in` (with the secret in TEST_SECRET_HEADER) signs a
 *   seeded test teammate (TEST_USERS, `e2e-…@example.com`) in to the local Supabase with a real
 *   Supabase session. Nothing else changes: the Kudos gate (Slack identity, workspace, directory),
 *   row level security and the role guards run exactly as for Sign in with Slack, because the test
 *   people are seeded with a Slack identity, a workspace and a role like real teammates.
 * - The fake Slack API: the Slack client talks to KUDOS_TEST_SLACK_API_URL (a local fake) instead
 *   of slack.com, so a test run never reaches a real workspace.
 *
 * It is off unless EVERY condition holds (testModeDecision()); any failed one means off, and the
 * normal Sign in with Slack and slack.com apply:
 *   a. KUDOS_TEST_AUTH=1
 *   b. KUDOS_TEST_AUTH_SECRET is set and at least TEST_SECRET_MIN_LENGTH characters
 *   c. KUDOS_ENVIRONMENT=test ("staging" and "production" never turn it on)
 *   d. (per request) the request carries the secret (TEST_SECRET_HEADER, compared in constant time)
 *   e. not on Vercel at all (VERCEL is set on every Vercel build and function, whatever VERCEL_ENV
 *      says; our staging is a production deploy, so VERCEL_ENV can't tell environments apart, and
 *      CI runs `next start`, where NODE_ENV=production is normal, so NODE_ENV can't either)
 *   f. NEXT_PUBLIC_SITE_URL's host and (per request) the request's host are local (localhost,
 *      127.0.0.1) or a private network name listed in KUDOS_TEST_AUTH_HOSTS (PRIVATE_NAME), and never
 *      a production host (KUDOS_PRODUCTION_HOSTS), a *.vercel.app host or any other public address:
 *      the staging site is one, so it's refused without being named here
 *   g. NEXT_PUBLIC_SUPABASE_URL is a local Supabase (localhost / 127.0.0.1): never the shared project
 *
 * Demo mode, staging open access and the Slack gate for real sessions are untouched.
 */

type Env = Record<string, string | undefined>;

/**
 * The server's environment for test mode: process.env, with the two public URLs read the way the
 * app reads them (Next inlines NEXT_PUBLIC_ values at build time), so the "local site" and
 * "local Supabase" checks see the very values the app uses, never a runtime value it ignores.
 */
export function testModeEnv(): Env {
  return { ...process.env, NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL, NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL };
}

export const TEST_SECRET_HEADER = "x-kudos-test-secret";
export const TEST_SECRET_MIN_LENGTH = 32;
export const TEST_ENVIRONMENT = "test";

/**
 * Names only a private network can use: one label ("devbox"), or a suffix nobody can register
 * (RFC 2606 / 6761 / 6762, and .internal). KUDOS_TEST_AUTH_HOSTS may list only these, so no real site
 * (staging or production, whatever its address is or becomes) can ever run test mode.
 */
const PRIVATE_NAME = /^(?:[a-z0-9-]+|(?:[a-z0-9-]+\.)+(?:localhost|local|test|internal|home\.arpa))$/;

const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/**
 * The seeded test teammates (fake people only: `e2e-…@example.com`, names starting "E2E "), one per
 * role plus a second member who receives kudos. They exist only in the throwaway e2e database
 * (e2e/seed.ts); no migration adds them. Their role is their people_giving_settings row, so the
 * app's own role checks decide what each may do.
 */
export const TEST_USERS = {
  member: { email: "e2e-member@example.com", name: "E2E Member", slackUserId: "UE2EMEMBER", role: "member" },
  receiver: { email: "e2e-receiver@example.com", name: "E2E Receiver", slackUserId: "UE2ERECEIVER", role: "member" },
  rewards_manager: { email: "e2e-rewards-manager@example.com", name: "E2E Rewards Manager", slackUserId: "UE2EREWARDS", role: "rewards_manager" },
  admin: { email: "e2e-admin@example.com", name: "E2E Admin", slackUserId: "UE2EADMIN", role: "admin" },
  super_admin: { email: "e2e-super-admin@example.com", name: "E2E Super Admin", slackUserId: "UE2ESUPER", role: "super_admin" },
} as const;

export type TestUserKey = keyof typeof TEST_USERS;

/** The marker of test data: `e2e-<letters, digits, dashes>@example.com` (find and remove them by it). */
export const TEST_EMAIL_PATTERN = /^e2e-[a-z0-9-]+@example\.com$/;

export function isTestEmail(email: string | null | undefined): boolean {
  return typeof email === "string" && TEST_EMAIL_PATTERN.test(email);
}

/** The test user for a sign-in request's `user`, or null (anything that isn't one of TEST_USERS). */
export function testUser(key: unknown): (typeof TEST_USERS)[TestUserKey] | null {
  if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(TEST_USERS, key)) return null;
  const user = TEST_USERS[key as TestUserKey];
  return isTestEmail(user.email) ? user : null;
}

export type TestModeDecision = { on: true; refused: null } | { on: false; refused: string | null };

/** Whether test mode is on for this server (conditions a, b, c, e, f for the site and g), and why not. */
export function testModeDecision(env: Env = testModeEnv()): TestModeDecision {
  if (env.KUDOS_TEST_AUTH !== "1") return { on: false, refused: null };
  const refuse = (refused: string): TestModeDecision => ({ on: false, refused });
  if (env.VERCEL) return refuse("it never runs on Vercel (VERCEL is set)");
  if ((env.KUDOS_ENVIRONMENT?.trim().toLowerCase() || "") !== TEST_ENVIRONMENT) return refuse("KUDOS_ENVIRONMENT must be test");
  if ((env.KUDOS_TEST_AUTH_SECRET ?? "").length < TEST_SECRET_MIN_LENGTH) return refuse(`KUDOS_TEST_AUTH_SECRET must be at least ${TEST_SECRET_MIN_LENGTH} characters`);
  const site = urlHost(env.NEXT_PUBLIC_SITE_URL);
  if (!site) return refuse("NEXT_PUBLIC_SITE_URL must be set to the local site");
  const siteProblem = hostProblem(env, site);
  if (siteProblem) return refuse(`NEXT_PUBLIC_SITE_URL: ${siteProblem}`);
  const supabase = urlHost(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!supabase || !LOCAL_HOSTS.has(supabase)) return refuse("NEXT_PUBLIC_SUPABASE_URL must be a local Supabase (localhost or 127.0.0.1)");
  return { on: true, refused: null };
}

let warned = false;

/** testModeDecision() for this server, warning once (never the secret) when the flag is set but refused. */
export function isTestMode(env: Env = testModeEnv()): boolean {
  const decision = testModeDecision(env);
  if (decision.refused && !warned) {
    warned = true;
    console.error(`KUDOS_TEST_AUTH=1 is set but test mode is OFF: ${decision.refused}. Everyone signs in with Slack as usual.`);
  }
  return decision.on;
}

export interface TestRequest {
  /** The Host header. */
  host: string | null;
  /** X-Forwarded-Host, when a proxy set one: it has to pass too. */
  forwardedHost: string | null;
  /** The TEST_SECRET_HEADER header. */
  secret: string | null;
}

/** Test sign-in for one request: test mode on (testModeDecision()), a local request host (f) and the secret (d). */
export function testSignInAllowed(env: Env, request: TestRequest): { ok: true } | { ok: false; reason: string } {
  if (!isTestMode(env)) return { ok: false, reason: "off" };
  // The Host header is required; a proxy's X-Forwarded-Host (when there is one) has to pass too.
  const headers = request.forwardedHost === null ? [request.host] : [request.host, request.forwardedHost];
  for (const header of headers) {
    const host = headerHost(header);
    if (!host || hostProblem(env, host)) return { ok: false, reason: "host" };
  }
  if (!secretMatches(env.KUDOS_TEST_AUTH_SECRET, request.secret)) return { ok: false, reason: "secret" };
  return { ok: true };
}

/** Constant-time comparison of SHA-256 digests (so neither the length nor a prefix leaks). */
export function secretMatches(expected: string | undefined, given: string | null | undefined): boolean {
  if (!expected || expected.length < TEST_SECRET_MIN_LENGTH || typeof given !== "string" || given.length === 0) return false;
  const a = createHash("sha256").update(expected, "utf8").digest();
  const b = createHash("sha256").update(given, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * The fake Slack API's base URL while test mode is on; null when it's off (the Slack client uses
 * slack.com). In test mode KUDOS_TEST_SLACK_API_URL must be a local http(s) URL, or this throws:
 * a test run never falls back to slack.com with whatever bot token the shell has.
 */
export function testSlackApiUrl(env: Env = testModeEnv()): string | null {
  if (!isTestMode(env)) return null;
  const refuse = () => new Error("Test mode is on, so Slack calls go only to the local fake Slack API: set KUDOS_TEST_SLACK_API_URL to it (a localhost URL).");
  let url: URL;
  try {
    url = new URL(env.KUDOS_TEST_SLACK_API_URL?.trim() ?? "");
  } catch {
    throw refuse();
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !LOCAL_HOSTS.has(url.hostname)) throw refuse();
  return url.toString().replace(/\/+$/, "");
}

/**
 * The local fake of Google's Address Validation API while test mode is on (its `url` null = don't ask
 * at all, so a test run never sends an address to Google). Test mode off: `testMode` false, and
 * KUDOS_TEST_GOOGLE_ADDRESS_URL is ignored, so it can't point a real site anywhere else.
 */
export function testGoogleAddressUrl(env: Env = testModeEnv()): { testMode: boolean; url: string | null } {
  if (!isTestMode(env)) return { testMode: false, url: null };
  try {
    const url = new URL(env.KUDOS_TEST_GOOGLE_ADDRESS_URL?.trim() ?? "");
    return { testMode: true, url: url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname) ? url.toString() : null };
  } catch {
    return { testMode: true, url: null };
  }
}

/** Why `host` may not run test mode, or null when it may. */
function hostProblem(env: Env, host: string): string | null {
  if (host.endsWith(".vercel.app")) return `${host} is a Vercel host`;
  if (listed(env.KUDOS_PRODUCTION_HOSTS).includes(host)) return `${host} is a production host (KUDOS_PRODUCTION_HOSTS)`;
  if (LOCAL_HOSTS.has(host)) return null;
  if (listed(env.KUDOS_TEST_AUTH_HOSTS).includes(host)) return PRIVATE_NAME.test(host) ? null : `${host} is a public address, so it can't be a test host`;
  return `${host} isn't local (localhost, 127.0.0.1 or KUDOS_TEST_AUTH_HOSTS)`;
}

function listed(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

function urlHost(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    return new URL(url.trim()).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** A Host header's host name ("localhost:3000" → "localhost"), or null when it isn't one. */
function headerHost(header: string | null): string | null {
  if (!header?.trim() || /[\s/\\@?#]/.test(header.trim())) return null;
  return urlHost(`http://${header.trim()}`);
}
