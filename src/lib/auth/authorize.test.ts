import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { isOwner, NO_OWNERS, ownerEmailSet, readOwnerEmails } from "./allowlist";
import { authorizeAdmin, type SessionUser } from "./authorize";
import { safeNextPath } from "./redirect";

const user = (email: string | null, emailVerified = true): SessionUser => ({ id: "u1", email, emailVerified });
const OWNERS = ownerEmailSet(PLACEHOLDER_OWNER_EMAILS);

describe("owners (the admin_allowlist table)", () => {
  it("live in the database, not in the code: allowlist.ts holds no email address", () => {
    const source = readFileSync(path.join(import.meta.dirname, "allowlist.ts"), "utf8");
    expect(source.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []).toEqual([]);
  });

  it("accepts an owner's email regardless of case and surrounding spaces", () => {
    for (const email of PLACEHOLDER_OWNER_EMAILS) {
      expect(isOwner(OWNERS, email)).toBe(true);
      expect(isOwner(OWNERS, `  ${email.toUpperCase()} `)).toBe(true);
    }
  });

  it("reads the table's rows as is_admin() compares them: lowercase, never trimmed; blanks dropped", () => {
    expect([...ownerEmailSet(["Owner-1@Example.com", "", null, undefined, "owner-1@example.com"])]).toEqual(["owner-1@example.com"]);
    // A row with stray spaces matches nobody, here as in the database (a.email = auth_email()), so
    // it isn't kept: it never counts as an owner (the last-super-admin guard counts the set).
    const padded = ownerEmailSet([" owner-2@example.com ", "owner-3@example.com\t", "   "]);
    expect(padded.size).toBe(0);
    expect(isOwner(padded, "owner-2@example.com")).toBe(false);
    expect(isOwner(padded, " owner-2@example.com ")).toBe(false);
  });

  // Lookalikes stay on example.com so no real mailbox appears in test data.
  it.each([
    "maya.cohen@example.com",
    "avweinreb@example.com",
    "avweinreb+admin@example.com",
    "avi@example.com",
    "owner-1@example.com.example.com",
    "owner@example.com",
    "",
  ])("refuses %s", (email) => {
    expect(isOwner(OWNERS, email)).toBe(false);
  });

  it("refuses an owner's address with extra characters around it", () => {
    for (const email of PLACEHOLDER_OWNER_EMAILS) {
      expect(isOwner(OWNERS, `x${email}`)).toBe(false);
      expect(isOwner(OWNERS, `${email}.example.com`)).toBe(false);
      expect(isOwner(OWNERS, email.replace("@", "+admin@"))).toBe(false);
    }
  });

  it("refuses missing emails", () => {
    expect(isOwner(OWNERS, null)).toBe(false);
    expect(isOwner(OWNERS, undefined)).toBe(false);
  });

  it("an empty table means no owners", async () => {
    const owners = await readOwnerEmails(async () => []);
    expect(owners.size).toBe(0);
    for (const email of PLACEHOLDER_OWNER_EMAILS) expect(isOwner(owners, email)).toBe(false);
  });

  it("a read that fails means no owners, with one logged error that names no email", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const owners = await readOwnerEmails(async () => {
        throw new Error("permission denied for owner-1@example.com (and 'someone@example.org')");
      });
      expect(owners).toBe(NO_OWNERS);
      expect(owners.size).toBe(0);
      expect(error).toHaveBeenCalledTimes(1);
      const logged = error.mock.calls.flat().map(String).join(" ");
      expect(logged).toMatch(/admin_allowlist/);
      expect(logged).not.toMatch(/@/);
    } finally {
      error.mockRestore();
    }
  });
});

describe("authorizeAdmin", () => {
  it("refuses signed-out visitors", () => {
    expect(authorizeAdmin(null)).toEqual({ ok: false, reason: "signed_out" });
    expect(authorizeAdmin(null, { owner: true })).toEqual({ ok: false, reason: "signed_out" });
  });

  it("refuses a signed-in email that is neither an owner nor an admin by role", () => {
    expect(authorizeAdmin(user("maya.cohen@example.com"))).toEqual({ ok: false, reason: "not_allowlisted" });
    expect(authorizeAdmin(user("maya.cohen@example.com"), { owner: false, role: "member" })).toEqual({ ok: false, reason: "not_allowlisted" });
    expect(authorizeAdmin(user("maya.cohen@example.com"), { role: "rewards_manager" })).toEqual({ ok: false, reason: "not_allowlisted" });
  });

  it("refuses an owner's email that has not been verified", () => {
    expect(authorizeAdmin(user(PLACEHOLDER_OWNER_EMAILS[0]!, false), { owner: true })).toEqual({ ok: false, reason: "unverified_email" });
    expect(authorizeAdmin(user(null), { owner: true })).toEqual({ ok: false, reason: "unverified_email" });
  });

  it("allows a verified owner (with super admin permissions, whatever their role)", () => {
    for (const role of [undefined, "member", "rewards_manager", "admin", "super_admin"] as const) {
      expect(authorizeAdmin(user(PLACEHOLDER_OWNER_EMAILS[1]!), { owner: true, role })).toMatchObject({ ok: true, user: { access: "owner" } });
    }
  });

  it("without the owner lookup nobody is an owner (the guards look it up in admin_allowlist)", () => {
    expect(authorizeAdmin(user(PLACEHOLDER_OWNER_EMAILS[0]!))).toEqual({ ok: false, reason: "not_allowlisted" });
    expect(authorizeAdmin(user(PLACEHOLDER_OWNER_EMAILS[0]!), { owner: false, role: "admin" })).toMatchObject({ ok: true, user: { access: "admin" } });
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

describe("Slack sign-in only", () => {
  const admin = { id: "u1", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };

  it("a session that didn't sign in with Slack never passes the admin check, even an owner's", () => {
    expect(authorizeAdmin({ ...admin, signInMethod: "other" }, { owner: true })).toEqual({ ok: false, reason: "not_slack" });
    expect(authorizeAdmin({ ...admin, signInMethod: "slack", slackUserId: "U0OWNER" }, { owner: true }).ok).toBe(true);
  });
});
