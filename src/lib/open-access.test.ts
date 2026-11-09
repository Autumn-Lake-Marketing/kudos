import { afterEach, describe, expect, it, vi } from "vitest";
import { isAdminEmail } from "@/lib/auth/allowlist";
import { authorizeAdmin } from "@/lib/auth/authorize";
import {
  DEFAULT_OPEN_ACCESS_EMAIL,
  isOpenAccess,
  isOpenAccessUser,
  openAccessEmail,
  openAccessUser,
} from "./open-access";

describe("staging open access (no sign-in)", () => {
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

  it("works in a production build on Vercel (unlike demo mode)", () => {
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
