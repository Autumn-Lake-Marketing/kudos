import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isTestEmail,
  secretMatches,
  TEST_SECRET_MIN_LENGTH,
  TEST_USERS,
  testModeDecision,
  testSignInAllowed,
  testSlackApiUrl,
  testUser,
} from "@/lib/test-mode";

const SECRET = "e2e-secret-0123456789abcdef0123456789";

/** Every condition met (a, b, c, e, f for the site, g). */
const ON = {
  KUDOS_TEST_AUTH: "1",
  KUDOS_TEST_AUTH_SECRET: SECRET,
  KUDOS_ENVIRONMENT: "test",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
};

const LOCAL_REQUEST = { host: "localhost:3000", forwardedHost: null, secret: SECRET };

afterEach(() => {
  vi.restoreAllMocks();
});

/** A real site's public address (the staging site has one like it; the repo doesn't name it). */
const REAL_SITE = "kudos-staging.company.example";

describe("test mode (testModeDecision)", () => {
  it("is off by default, with nothing to warn about", () => {
    expect(testModeDecision({})).toEqual({ on: false, refused: null });
    expect(testModeDecision({ ...ON, KUDOS_TEST_AUTH: undefined })).toEqual({ on: false, refused: null });
  });

  it("is on only when every condition holds", () => {
    expect(testModeDecision(ON)).toEqual({ on: true, refused: null });
    expect(testModeDecision({ ...ON, NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000", NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321" }).on).toBe(true);
  });

  it("a: needs KUDOS_TEST_AUTH to be exactly 1", () => {
    for (const flag of ["0", "true", "yes", " 1", ""]) expect(testModeDecision({ ...ON, KUDOS_TEST_AUTH: flag }).on, flag).toBe(false);
  });

  it(`b: refuses a missing secret or one shorter than ${TEST_SECRET_MIN_LENGTH} characters`, () => {
    expect(testModeDecision({ ...ON, KUDOS_TEST_AUTH_SECRET: undefined })).toMatchObject({ on: false, refused: expect.stringContaining("KUDOS_TEST_AUTH_SECRET") });
    expect(testModeDecision({ ...ON, KUDOS_TEST_AUTH_SECRET: "x".repeat(TEST_SECRET_MIN_LENGTH - 1) }).on).toBe(false);
    expect(testModeDecision({ ...ON, KUDOS_TEST_AUTH_SECRET: "x".repeat(TEST_SECRET_MIN_LENGTH) }).on).toBe(true);
  });

  it("c: needs KUDOS_ENVIRONMENT=test (staging, production and unset never turn it on)", () => {
    for (const environment of ["staging", "production", "", undefined, "testing", "e2e"]) {
      expect(testModeDecision({ ...ON, KUDOS_ENVIRONMENT: environment }), String(environment)).toMatchObject({ on: false, refused: "KUDOS_ENVIRONMENT must be test" });
    }
  });

  it("e: never on Vercel, whatever VERCEL_ENV says", () => {
    for (const vercelEnv of [undefined, "production", "preview", "development"]) {
      expect(testModeDecision({ ...ON, VERCEL: "1", VERCEL_ENV: vercelEnv }), String(vercelEnv)).toMatchObject({ on: false, refused: expect.stringContaining("Vercel") });
    }
  });

  it("f: refuses a site that isn't local, the staging site, any *.vercel.app and production hosts", () => {
    for (const site of [undefined, "", "not a url", "https://kudos.example.com", `https://${REAL_SITE}`, "https://kudos-git-feat-x.vercel.app"]) {
      expect(testModeDecision({ ...ON, NEXT_PUBLIC_SITE_URL: site }).on, String(site)).toBe(false);
    }
    expect(testModeDecision({ ...ON, KUDOS_PRODUCTION_HOSTS: "localhost" }).on).toBe(false);
  });

  it("f: KUDOS_TEST_AUTH_HOSTS adds private host names, never a public address, production or a Vercel host", () => {
    const site = { ...ON, NEXT_PUBLIC_SITE_URL: "http://kudos.test:3000" };
    expect(testModeDecision(site).on).toBe(false);
    expect(testModeDecision({ ...site, KUDOS_TEST_AUTH_HOSTS: "kudos.test" }).on).toBe(true);
    expect(testModeDecision({ ...site, KUDOS_TEST_AUTH_HOSTS: "kudos.test", KUDOS_PRODUCTION_HOSTS: "kudos.test" }).on).toBe(false);
    // Listing a public address doesn't make it a test host: the staging site, or any real site, never runs test mode.
    for (const host of [REAL_SITE, "kudos-staging.vercel.app", "kudos.company.com", "localhost.company.com", "kudos.company.com."]) {
      expect(testModeDecision({ ...ON, NEXT_PUBLIC_SITE_URL: `https://${host}`, KUDOS_TEST_AUTH_HOSTS: `${host},kudos.test` }).on, host).toBe(false);
    }
    for (const host of ["devbox", "kudos.internal", "box.local", "kudos.localhost"]) {
      expect(testModeDecision({ ...ON, NEXT_PUBLIC_SITE_URL: `http://${host}:3000`, KUDOS_TEST_AUTH_HOSTS: host }).on, host).toBe(true);
    }
  });

  it("g: refuses any Supabase that isn't local (never the shared project)", () => {
    for (const url of [undefined, "", "https://example.supabase.co", "http://supabase.internal:54321"]) {
      expect(testModeDecision({ ...ON, NEXT_PUBLIC_SUPABASE_URL: url }), String(url)).toMatchObject({ on: false, refused: expect.stringContaining("NEXT_PUBLIC_SUPABASE_URL") });
    }
    // KUDOS_TEST_AUTH_HOSTS never makes a remote Supabase local.
    expect(testModeDecision({ ...ON, NEXT_PUBLIC_SUPABASE_URL: "https://db.example.com", KUDOS_TEST_AUTH_HOSTS: "db.example.com" }).on).toBe(false);
  });

  it("warns once when the flag is set but refused, never with the secret", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/test-mode");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = { ...ON, KUDOS_ENVIRONMENT: "staging" };
    expect(fresh.isTestMode(refused)).toBe(false);
    expect(fresh.isTestMode(refused)).toBe(false);
    expect(fresh.isTestMode({})).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("test mode is OFF");
    expect(String(error.mock.calls[0]?.[0])).not.toContain(SECRET);
  });
});

describe("test sign-in for one request (testSignInAllowed)", () => {
  it("lets a local request with the secret through", () => {
    expect(testSignInAllowed(ON, LOCAL_REQUEST)).toEqual({ ok: true });
    expect(testSignInAllowed(ON, { ...LOCAL_REQUEST, host: "127.0.0.1:3000" })).toEqual({ ok: true });
  });

  it("is off when test mode is off, whatever the request carries", () => {
    expect(testSignInAllowed({}, LOCAL_REQUEST)).toEqual({ ok: false, reason: "off" });
    expect(testSignInAllowed({ ...ON, VERCEL: "1" }, LOCAL_REQUEST)).toEqual({ ok: false, reason: "off" });
  });

  it("d: refuses a missing, wrong, short or longer secret", () => {
    for (const secret of [null, "", SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase(), "x".repeat(SECRET.length)]) {
      expect(testSignInAllowed(ON, { ...LOCAL_REQUEST, secret }), String(secret)).toEqual({ ok: false, reason: "secret" });
    }
  });

  it("f: refuses the staging site, production hosts and anything not local as the request host", () => {
    for (const host of [null, "", REAL_SITE, "kudos.example.com", "localhost.evil.com", "evil.com#localhost", "user@localhost", "localhost/x", "a, localhost"]) {
      expect(testSignInAllowed(ON, { ...LOCAL_REQUEST, host }), String(host)).toEqual({ ok: false, reason: "host" });
    }
    expect(testSignInAllowed({ ...ON, KUDOS_PRODUCTION_HOSTS: "kudos.example.com" }, { ...LOCAL_REQUEST, host: "kudos.example.com" })).toEqual({ ok: false, reason: "host" });
  });

  it("f: a proxy's X-Forwarded-Host has to be local too", () => {
    expect(testSignInAllowed(ON, { ...LOCAL_REQUEST, forwardedHost: "localhost:3000" })).toEqual({ ok: true });
    for (const forwardedHost of ["", REAL_SITE, "kudos.example.com", "localhost, kudos.example.com"]) {
      expect(testSignInAllowed(ON, { ...LOCAL_REQUEST, forwardedHost }), forwardedHost).toEqual({ ok: false, reason: "host" });
    }
  });
});

describe("secretMatches", () => {
  it("compares the whole secret and never accepts a short configured one", () => {
    expect(secretMatches(SECRET, SECRET)).toBe(true);
    expect(secretMatches(SECRET, `${SECRET} `)).toBe(false);
    expect(secretMatches("short-secret", "short-secret")).toBe(false);
    expect(secretMatches(undefined, "")).toBe(false);
    expect(secretMatches(SECRET, undefined)).toBe(false);
  });
});

describe("the test users", () => {
  it("are fake people only: e2e-…@example.com, names starting with E2E", () => {
    for (const user of Object.values(TEST_USERS)) {
      expect(isTestEmail(user.email), user.email).toBe(true);
      expect(user.name.startsWith("E2E "), user.name).toBe(true);
    }
    expect(new Set(Object.values(TEST_USERS).map((u) => u.role))).toEqual(new Set(["member", "rewards_manager", "admin", "super_admin"]));
  });

  it("can't be anyone else: only the listed keys pick a user", () => {
    expect(testUser("admin")?.email).toBe("e2e-admin@example.com");
    for (const key of ["owner", "maya.cohen@example.com", "__proto__", "constructor", "toString", "", null, 1, { user: "admin" }]) {
      expect(testUser(key), String(key)).toBeNull();
    }
    for (const email of ["maya.cohen@example.com", "e2e-admin@example.com.evil.com", "E2E-admin@example.com", "e2e-admin@mail.example.com", "e2e-@example.com", null]) {
      expect(isTestEmail(email), String(email)).toBe(false);
    }
  });
});

describe("the fake Slack API (testSlackApiUrl)", () => {
  it("is used only in test mode, and only at a local address", () => {
    expect(testSlackApiUrl({ ...ON, KUDOS_TEST_SLACK_API_URL: "http://127.0.0.1:4010/api/" })).toBe("http://127.0.0.1:4010/api");
    expect(testSlackApiUrl({ ...ON, KUDOS_ENVIRONMENT: "production", KUDOS_TEST_SLACK_API_URL: "http://127.0.0.1:4010/api" })).toBeNull();
    expect(testSlackApiUrl({ KUDOS_TEST_SLACK_API_URL: "http://127.0.0.1:4010/api" })).toBeNull();
    expect(testSlackApiUrl({})).toBeNull();
  });

  it("in test mode, refuses to fall back to slack.com when the fake's address is missing or not local", () => {
    for (const url of [undefined, "", "https://slack.com/api", "http://evil.example.com/api", "ftp://127.0.0.1/api", "not a url"]) {
      expect(() => testSlackApiUrl({ ...ON, KUDOS_TEST_SLACK_API_URL: url }), String(url)).toThrow(/KUDOS_TEST_SLACK_API_URL/);
    }
  });
});
