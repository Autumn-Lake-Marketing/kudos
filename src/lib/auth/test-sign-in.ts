import "server-only";
import { isTestEmail, testSignInAllowed, testUser, type TestRequest, type TestUserKey } from "@/lib/test-mode";

/** A cookie the sign-in writes (Supabase's own session cookies, from @supabase/ssr). */
export interface CookieToSet {
  name: string;
  value: string;
  options: Record<string, unknown>;
}

export interface TestSignInDeps {
  /** The directory row for an email (read with the service role), or null. */
  findPerson(email: string): Promise<{ email: string | null } | null>;
  /**
   * Signs the email in to the local Supabase (a real Supabase session) and returns its cookies.
   * Only ever called for a seeded test teammate, after every test-mode check passed.
   */
  signIn(email: string): Promise<{ ok: true; cookies: CookieToSet[] } | { ok: false; error: string }>;
}

export type TestSignInOutcome =
  /** Test mode is off, the host isn't local or the secret is wrong: nothing here exists. */
  | { status: 404 }
  | { status: 400; error: string }
  | { status: 500; error: string }
  | { status: 200; user: TestUserKey; email: string; cookies: CookieToSet[] };

/**
 * Test sign-in (`POST /api/test-auth/sign-in`, body `{"user": "<TEST_USERS key>"}`): only with test
 * mode on, a local host and the secret (testSignInAllowed()); only for a seeded test teammate (the
 * TEST_USERS email, whose directory row must exist). It hands out a normal Supabase session, so the
 * Kudos gate, row level security and the role guards decide everything after it, as for Sign in
 * with Slack. Any refusal before the secret is checked is a 404 with no detail.
 */
export async function testSignIn(env: Record<string, string | undefined>, request: TestRequest, readBody: () => Promise<unknown>, deps: TestSignInDeps): Promise<TestSignInOutcome> {
  const allowed = testSignInAllowed(env, request);
  if (!allowed.ok) {
    if (allowed.reason !== "off") console.warn(`Test sign-in refused (${allowed.reason}).`);
    return { status: 404 };
  }
  let body: unknown = null;
  try {
    body = await readBody();
  } catch {
    body = null;
  }
  const key = body && typeof body === "object" ? (body as { user?: unknown }).user : null;
  const user = testUser(key);
  if (!user) return { status: 400, error: "Unknown test user." };
  const person = await deps.findPerson(user.email);
  // Only a seeded test teammate: the row must be there, with the test email.
  if (!person || !isTestEmail(person.email)) return { status: 400, error: "That test user isn't seeded (run the e2e seed)." };
  const session = await deps.signIn(user.email);
  if (!session.ok) return { status: 500, error: session.error };
  return { status: 200, user: key as TestUserKey, email: user.email, cookies: session.cookies };
}
