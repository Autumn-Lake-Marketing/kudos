import { describe, expect, it } from "vitest";
import { ADMIN_EMAILS, isAdminEmail } from "./allowlist";
import { authorizeAdmin, signedInWithGoogle, type SessionUser } from "./authorize";
import { safeNextPath } from "./redirect";

const user = (email: string | null, emailVerified = true): SessionUser => ({ id: "u1", email, emailVerified });

describe("admin allowlist", () => {
  it("is exactly the three emails from the spec", () => {
    expect([...ADMIN_EMAILS].sort()).toEqual(
      ["avi@autumnlakemarketing.com", "avweinreb@autumnlakemarketing.com", "avweinreb@gmail.com"].sort(),
    );
  });

  it("accepts allowlisted emails regardless of case and surrounding spaces", () => {
    for (const email of ADMIN_EMAILS) {
      expect(isAdminEmail(email)).toBe(true);
      expect(isAdminEmail(`  ${email.toUpperCase()} `)).toBe(true);
    }
  });

  // Lookalikes stay on example.com so no real mailbox appears in test data.
  it.each([
    "maya.cohen@example.com",
    "avweinreb@example.com",
    "avweinreb+admin@example.com",
    "avi@example.com",
    "avweinreb@autumnlakemarketing.com.example.com",
    "",
  ])("refuses %s", (email) => {
    expect(isAdminEmail(email)).toBe(false);
  });

  it("refuses an allowlisted address with extra characters around it", () => {
    for (const email of ADMIN_EMAILS) {
      expect(isAdminEmail(`x${email}`)).toBe(false);
      expect(isAdminEmail(`${email}.example.com`)).toBe(false);
      expect(isAdminEmail(email.replace("@", "+admin@"))).toBe(false);
    }
  });

  it("refuses missing emails", () => {
    expect(isAdminEmail(null)).toBe(false);
    expect(isAdminEmail(undefined)).toBe(false);
  });
});

describe("authorizeAdmin", () => {
  it("refuses signed-out visitors", () => {
    expect(authorizeAdmin(null)).toEqual({ ok: false, reason: "signed_out" });
  });

  it("refuses a signed-in, non-allowlisted email", () => {
    expect(authorizeAdmin(user("maya.cohen@example.com"))).toEqual({ ok: false, reason: "not_allowlisted" });
  });

  it("refuses an allowlisted email that has not been verified", () => {
    expect(authorizeAdmin(user(ADMIN_EMAILS[0]!, false))).toEqual({ ok: false, reason: "unverified_email" });
    expect(authorizeAdmin(user(null))).toEqual({ ok: false, reason: "unverified_email" });
  });

  it("allows a verified allowlisted email", () => {
    const decision = authorizeAdmin(user(ADMIN_EMAILS[1]!));
    expect(decision.ok).toBe(true);
  });
});

describe("safeNextPath", () => {
  it("keeps same-site paths", () => {
    expect(safeNextPath("/admin/people")).toBe("/admin/people");
  });

  it.each(["https://evil.example.com", "//evil.example.com", "/\\evil.example.com", "admin", null, undefined])(
    "rejects %s",
    (next) => {
      expect(safeNextPath(next)).toBe("/");
    },
  );

  // F9: URL parsing strips tab / CR / LF and reads "\" as "/", so these became "//evil.example".
  it.each(["/\n/evil.example", "/\r/evil.example", "/\t/evil.example", "/\t\t/evil.example", "/ /evil.example", "/\u0000/evil.example", "/\u007f/evil.example", "/a\\b", "/\\\\evil"])(
    "rejects control characters, whitespace and backslashes: %j",
    (next) => {
      expect(safeNextPath(next)).toBe("/");
    },
  );

  it("rejects dot segments that collapse into //host", () => {
    for (const next of ["/.//evil.com", "/%2e%2e//evil.com", "/a/..//evil.com", "/%2E//evil.com"]) expect(safeNextPath(next), next).toBe("/");
    expect(safeNextPath("/a/../admin")).toBe("/admin");
  });

  it("whatever it returns stays on this site", () => {
    for (const next of ["/\n/evil.example", "/\t/evil.example", "/%0a/evil", "/%2F%2Fevil.example", "/./%2e/evil", "/admin?x=//evil#//evil", "/.//evil.com", "/%2e%2e//evil.com"]) {
      const out = safeNextPath(next);
      expect(new URL(out, "https://kudos.example.com").origin, JSON.stringify(next)).toBe("https://kudos.example.com");
    }
  });

  it("keeps an encoded newline as text (it can't change the host), and keeps the query and hash", () => {
    expect(safeNextPath("/%0a/evil")).toBe("/%0a/evil");
    expect(safeNextPath("/prizes?tab=gift#top")).toBe("/prizes?tab=gift#top");
  });
});

describe("F21: Google sign-in only", () => {
  const admin = { id: "u1", email: "avweinreb@autumnlakemarketing.com", emailVerified: true };

  it("a session that didn't sign in with Google never passes the admin check", () => {
    expect(authorizeAdmin({ ...admin, signInMethod: "other" })).toEqual({ ok: false, reason: "not_google" });
    expect(authorizeAdmin({ ...admin, signInMethod: "google" }).ok).toBe(true);
  });

  it("signedInWithGoogle reads the provider, the linked providers and the identities", () => {
    expect(signedInWithGoogle({ app_metadata: { provider: "google" } })).toBe(true);
    expect(signedInWithGoogle({ app_metadata: { provider: "email", providers: ["email", "google"] } })).toBe(true);
    expect(signedInWithGoogle({ app_metadata: { provider: "email" }, identities: [{ provider: "google" }] })).toBe(true);
    expect(signedInWithGoogle({ app_metadata: { provider: "email", providers: ["email"] } })).toBe(false);
    expect(signedInWithGoogle({})).toBe(false);
  });
});
