import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testSignIn, type TestSignInDeps } from "@/lib/auth/test-sign-in";
import { WebSlackClient } from "@/lib/slack/client";
import { TEST_SECRET_HEADER, TEST_USERS } from "@/lib/test-mode";

const SECRET = "e2e-secret-0123456789abcdef0123456789";
const ON = {
  KUDOS_TEST_AUTH: "1",
  KUDOS_TEST_AUTH_SECRET: SECRET,
  KUDOS_ENVIRONMENT: "test",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
};
const REQUEST = { host: "localhost:3000", forwardedHost: null, secret: SECRET };

function fakeDeps(rows: Record<string, { email: string | null }> = Object.fromEntries(Object.values(TEST_USERS).map((u) => [u.email, { email: u.email }]))) {
  const signedIn: string[] = [];
  const deps: TestSignInDeps = {
    findPerson: vi.fn(async (email: string) => rows[email] ?? null),
    signIn: vi.fn(async (email: string) => {
      signedIn.push(email);
      return { ok: true as const, cookies: [{ name: "sb-127-auth-token", value: "session", options: { path: "/", sameSite: "lax" } }] };
    }),
  };
  return { deps, signedIn };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("testSignIn", () => {
  it("signs a seeded test teammate in, by the TEST_USERS key", async () => {
    const { deps, signedIn } = fakeDeps();
    const outcome = await testSignIn(ON, REQUEST, async () => ({ user: "rewards_manager" }), deps);
    expect(outcome).toMatchObject({ status: 200, user: "rewards_manager", email: "e2e-rewards-manager@example.com" });
    expect(signedIn).toEqual(["e2e-rewards-manager@example.com"]);
  });

  it("is a 404 that reads nothing when test mode is off, the host isn't local or the secret is wrong", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases = [
      { env: {}, request: REQUEST },
      { env: { ...ON, VERCEL: "1" }, request: REQUEST },
      { env: { ...ON, KUDOS_ENVIRONMENT: "staging" }, request: REQUEST },
      { env: ON, request: { ...REQUEST, secret: null } },
      { env: ON, request: { ...REQUEST, secret: "wrong-secret-0123456789abcdef0123456789" } },
      { env: ON, request: { ...REQUEST, host: "kudos-staging-three.vercel.app" } },
    ];
    for (const { env, request } of cases) {
      const { deps } = fakeDeps();
      const body = vi.fn(async () => ({ user: "admin" }));
      expect(await testSignIn(env, request, body, deps)).toEqual({ status: 404 });
      expect(body).not.toHaveBeenCalled();
      expect(deps.findPerson).not.toHaveBeenCalled();
      expect(deps.signIn).not.toHaveBeenCalled();
    }
  });

  it("can't pick anyone who isn't a test user", async () => {
    for (const body of [{ user: "owner" }, { user: "maya.cohen@example.com" }, { user: "__proto__" }, { email: "e2e-admin@example.com" }, null, "admin"]) {
      const { deps } = fakeDeps();
      expect(await testSignIn(ON, REQUEST, async () => body, deps), JSON.stringify(body)).toEqual({ status: 400, error: "Unknown test user." });
      expect(deps.signIn).not.toHaveBeenCalled();
    }
    const { deps } = fakeDeps();
    expect(await testSignIn(ON, REQUEST, async () => Promise.reject(new SyntaxError("bad json")), deps)).toMatchObject({ status: 400 });
  });

  it("needs the test teammate's directory row (with the test email) to be seeded", async () => {
    const missing = fakeDeps({});
    expect(await testSignIn(ON, REQUEST, async () => ({ user: "admin" }), missing.deps)).toMatchObject({ status: 400 });
    expect(missing.deps.signIn).not.toHaveBeenCalled();
    const otherEmail = fakeDeps({ "e2e-admin@example.com": { email: "maya.cohen@example.com" } });
    expect(await testSignIn(ON, REQUEST, async () => ({ user: "admin" }), otherEmail.deps)).toMatchObject({ status: 400 });
    expect(otherEmail.deps.signIn).not.toHaveBeenCalled();
  });

  it("passes a sign-in failure on as a 500 (no session, no cookies)", async () => {
    const { deps } = fakeDeps();
    deps.signIn = vi.fn(async () => ({ ok: false as const, error: "Couldn't sign in (otp_expired)." }));
    expect(await testSignIn(ON, REQUEST, async () => ({ user: "member" }), deps)).toEqual({ status: 500, error: "Couldn't sign in (otp_expired)." });
  });
});

describe("POST /api/test-auth/sign-in", () => {
  const request = (headers: Record<string, string> = {}) =>
    new NextRequest("http://localhost:3000/api/test-auth/sign-in", { method: "POST", headers: { host: "localhost:3000", "content-type": "application/json", ...headers }, body: JSON.stringify({ user: "admin" }) });

  it("is a 404 when test mode is off, even with the secret", async () => {
    for (const [name, value] of Object.entries({ ...ON, KUDOS_TEST_AUTH: "" })) vi.stubEnv(name, value);
    const { POST, GET } = await import("@/app/api/test-auth/sign-in/route");
    const posted = await POST(request({ [TEST_SECRET_HEADER]: SECRET }));
    expect(posted.status).toBe(404);
    expect(posted.headers.get("set-cookie")).toBeNull();
    expect(GET().status).toBe(404);
  });

  it("is a 404 on Vercel even with every other condition and the secret", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [name, value] of Object.entries({ ...ON, VERCEL: "1", VERCEL_ENV: "development" })) vi.stubEnv(name, value);
    const { POST } = await import("@/app/api/test-auth/sign-in/route");
    const posted = await POST(request({ [TEST_SECRET_HEADER]: SECRET }));
    expect(posted.status).toBe(404);
    expect(posted.headers.get("set-cookie")).toBeNull();
  });
});

describe("the Slack client's address", () => {
  const capture = () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ ok: true, team_id: "T1" }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return { urls, fetchImpl };
  };

  it("is slack.com unless test mode is on with a local fake", async () => {
    const off = capture();
    vi.stubEnv("KUDOS_TEST_SLACK_API_URL", "http://127.0.0.1:4010/api");
    await new WebSlackClient("xoxb-test", off.fetchImpl).getTeamId();
    expect(off.urls).toEqual(["https://slack.com/api/auth.test"]);

    for (const [name, value] of Object.entries({ ...ON, KUDOS_TEST_SLACK_API_URL: "http://127.0.0.1:4010/api" })) vi.stubEnv(name, value);
    const on = capture();
    await new WebSlackClient("xoxb-test", on.fetchImpl).getTeamId();
    expect(on.urls).toEqual(["http://127.0.0.1:4010/api/auth.test"]);
  });

  it("sends a response_url reply to the fake in test mode, never to Slack", async () => {
    const off = capture();
    await new WebSlackClient("xoxb-test", off.fetchImpl).respond("https://hooks.slack.com/actions/T1/1/abc", { text: "Done" });
    expect(off.urls).toEqual(["https://hooks.slack.com/actions/T1/1/abc"]);

    for (const [name, value] of Object.entries({ ...ON, KUDOS_TEST_SLACK_API_URL: "http://127.0.0.1:4010/api" })) vi.stubEnv(name, value);
    const on = capture();
    await new WebSlackClient("xoxb-test", on.fetchImpl).respond("https://hooks.slack.com/actions/T1/1/abc", { text: "Done" });
    expect(on.urls).toEqual(["http://127.0.0.1:4010/api/response_url"]);
  });

  it("refuses every Slack call in test mode without a local fake (no slack.com with a real token)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [name, value] of Object.entries({ ...ON, KUDOS_TEST_SLACK_API_URL: "" })) vi.stubEnv(name, value);
    const none = capture();
    await expect(new WebSlackClient("xoxb-test", none.fetchImpl).getTeamId()).rejects.toThrow(/KUDOS_TEST_SLACK_API_URL/);
    expect(none.urls).toEqual([]);
  });
});
