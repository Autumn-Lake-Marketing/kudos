import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAdminEmail } from "@/lib/auth/allowlist";
import { authorizeAdmin } from "@/lib/auth/authorize";
import {
  DEFAULT_OPEN_ACCESS_EMAIL,
  isOpenAccess,
  openAccessDecision,
  isOpenAccessUser,
  openAccessEmail,
  openAccessUser,
} from "./open-access";

describe("staging open access (no sign-in)", () => {
  // The explicit staging opt-in (F2); the refusals are tested below.
  beforeEach(() => vi.stubEnv("KUDOS_ENVIRONMENT", "staging"));
  afterEach(() => vi.unstubAllEnvs());

  it("is off unless KUDOS_OPEN_ACCESS is exactly 1", () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", undefined);
    expect(isOpenAccess()).toBe(false);
    for (const value of ["", "0", "true", "yes", " 1"]) {
      vi.stubEnv("KUDOS_OPEN_ACCESS", value);
      expect(isOpenAccess(), JSON.stringify(value)).toBe(false);
    }
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    expect(isOpenAccess()).toBe(true);
  });

  it("works in a production build on Vercel (unlike demo mode) once KUDOS_ENVIRONMENT=staging", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    expect(isOpenAccess()).toBe(true);
  });

  it("defaults to Avi's work email, which is on the admin allowlist", () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", undefined);
    expect(openAccessEmail()).toBe("avweinreb@autumnlakemarketing.com");
    expect(DEFAULT_OPEN_ACCESS_EMAIL).toBe("avweinreb@autumnlakemarketing.com");
    expect(isAdminEmail(DEFAULT_OPEN_ACCESS_EMAIL)).toBe(true);
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "  ");
    expect(openAccessEmail()).toBe(DEFAULT_OPEN_ACCESS_EMAIL);
  });

  it("uses KUDOS_OPEN_ACCESS_EMAIL when set, normalized", () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "  Dana.Levi@Example.com ");
    expect(openAccessEmail()).toBe("dana.levi@example.com");
  });

  it("stands in as a verified user who passes the admin check by default", () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", undefined);
    const user = openAccessUser();
    expect(user).toEqual({ id: "open-access", email: DEFAULT_OPEN_ACCESS_EMAIL, emailVerified: true });
    expect(isOpenAccessUser(user)).toBe(true);
    expect(authorizeAdmin(user).ok).toBe(true);
  });

  it("a non-allowlisted open-access email still can't use admin", () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "maya.cohen@example.com");
    expect(authorizeAdmin(openAccessUser())).toEqual({ ok: false, reason: "not_allowlisted" });
  });

  it("never mistakes a real Supabase user for the stand-in", () => {
    expect(isOpenAccessUser(null)).toBe(false);
    expect(
      isOpenAccessUser({ id: "6f1c2a9e-1111-4b2b-9c3d-000000000001", email: DEFAULT_OPEN_ACCESS_EMAIL, emailVerified: true }),
    ).toBe(false);
  });
});

describe("F2: open access needs KUDOS_ENVIRONMENT=staging and is refused for production", () => {
  const on = { KUDOS_OPEN_ACCESS: "1" };

  it("allowed only with the explicit staging opt-in", () => {
    expect(openAccessDecision({ ...on, KUDOS_ENVIRONMENT: "staging" })).toEqual({ on: true, refused: null });
    expect(openAccessDecision({ ...on, KUDOS_ENVIRONMENT: " Staging ", VERCEL: "1" })).toEqual({ on: true, refused: null });
  });

  it("refused for production, for an unset environment on Vercel, and for any other value", () => {
    expect(openAccessDecision({ ...on, KUDOS_ENVIRONMENT: "production" })).toMatchObject({ on: false, refused: /production/ });
    expect(openAccessDecision({ ...on, VERCEL: "1" })).toMatchObject({ on: false, refused: /not set on Vercel/ });
    expect(openAccessDecision({ ...on })).toMatchObject({ on: false, refused: /must be staging/ });
    expect(openAccessDecision({ ...on, KUDOS_ENVIRONMENT: "preview" })).toMatchObject({ on: false, refused: /must be staging/ });
  });

  it("refused when the site URL's host is a production host", () => {
    const env = { ...on, KUDOS_ENVIRONMENT: "staging", KUDOS_PRODUCTION_HOSTS: "kudos.example.com,app.example.com" };
    expect(openAccessDecision({ ...env, NEXT_PUBLIC_SITE_URL: "https://app.example.com/home" })).toMatchObject({ on: false, refused: /app\.example\.com/ });
    expect(openAccessDecision({ ...env, NEXT_PUBLIC_SITE_URL: "https://kudos-staging.example.com" })).toEqual({ on: true, refused: null });
    expect(openAccessDecision({ ...env, NEXT_PUBLIC_SITE_URL: "not a url" })).toEqual({ on: true, refused: null });
  });

  it("no flag: off, and nothing to complain about", () => {
    expect(openAccessDecision({ KUDOS_ENVIRONMENT: "production" })).toEqual({ on: false, refused: null });
  });

  it("logs a refusal once, loudly", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "production");
    expect(isOpenAccess()).toBe(false);
    expect(isOpenAccess()).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toMatch(/KUDOS_OPEN_ACCESS=1 is set but open access is OFF/);
    vi.unstubAllEnvs();
    error.mockRestore();
  });
});
