import { describe, expect, it } from "vitest";
import { ADMIN_EMAILS, isAdminEmail } from "./allowlist";
import { authorizeAdmin, type SessionUser } from "./authorize";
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
});
