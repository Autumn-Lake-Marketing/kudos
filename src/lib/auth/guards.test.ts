import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KudosRole } from "@/lib/domain/types";
import type { SessionUser } from "./authorize";

const session = vi.hoisted(() => ({ user: null as SessionUser | null, state: null as { kind: "refused"; reason: string } | null }));
/**
 * The admin_allowlist table as the service role reads it (getOwnerReader()), and the roles the
 * signed-in teammate's own store answers. `owners` is an Error when the read fails.
 */
const db = vi.hoisted(() => ({ owners: [] as string[] | Error, ownerReads: 0, roles: new Map<string, KudosRole>() }));

vi.mock("./session", () => ({ getSessionUser: async () => session.user, getSessionState: async () => session.state ?? (session.user ? { kind: "ok", user: session.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getOwnerReader: () => ({
    listOwnerEmails: async () => {
      db.ownerReads += 1;
      if (db.owners instanceof Error) throw db.owners;
      return db.owners;
    },
  }),
  getUserStore: async () => ({
    getPersonByEmail: async (email: string) => (db.roles.has(email) ? { id: `p-${email}`, email, isActive: true, isGuest: false, isBot: false } : null),
    getPersonGiving: async (id: string) => {
      const role = db.roles.get(id.replace(/^p-/, ""));
      return role ? { personId: id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role } : null;
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { assertAdmin, assertFulfilment, assertSuperAdmin, requireAdminPage, requireUserPage, NotAdminError } = await import("./guards");

// The init migration's placeholders: what a fresh database's admin_allowlist holds.
const OWNER = "owner-3@example.com";
const slack = (email: string, extra: Partial<SessionUser> = {}): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack", slackUserId: "U0TEST", ...extra });

describe("server-side admin guards", () => {
  beforeEach(() => {
    session.user = null;
    session.state = null;
    db.owners = ["owner-1@example.com", "owner-2@example.com", "owner-3@example.com"];
    db.ownerReads = 0;
    db.roles = new Map();
  });

  it("assertAdmin refuses a non-allowlisted email (server actions + API routes)", async () => {
    session.user = { id: "u1", email: "maya.cohen@example.com", emailVerified: true };
    await expect(assertAdmin()).rejects.toBeInstanceOf(NotAdminError);
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
  });

  it("assertAdmin refuses signed-out callers, without reading the owner list", async () => {
    await expect(assertAdmin()).rejects.toThrow(/signed_out/);
    expect(db.ownerReads).toBe(0);
  });

  it("assertAdmin allows an owner (an email in admin_allowlist) with super admin permissions", async () => {
    session.user = { id: "u2", email: OWNER, emailVerified: true };
    await expect(assertAdmin()).resolves.toMatchObject({ email: OWNER, access: "owner" });
    await expect(assertSuperAdmin()).resolves.toMatchObject({ access: "owner" });
  });

  it("matches an owner's email whatever its case (and the sign-in's surrounding spaces), never a lookalike", async () => {
    db.owners = ["Owner-3@Example.COM"];
    session.user = slack("OWNER-3@example.com ");
    await expect(assertAdmin()).resolves.toMatchObject({ access: "owner" });
    session.user = slack("owner-3@example.com.example.com");
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    // A row with stray spaces is no owner (is_admin() wouldn't match it either).
    db.owners = [" owner-3@example.com "];
    session.user = slack("owner-3@example.com");
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
  });

  it("an empty admin_allowlist: nobody is an owner, and roles still decide", async () => {
    db.owners = [];
    session.user = slack(OWNER);
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    db.roles.set("tamar.bendavid@example.com", "super_admin");
    db.roles.set("daniel.levi@example.com", "admin");
    db.roles.set("yosef.katz@example.com", "rewards_manager");
    session.user = slack("tamar.bendavid@example.com");
    await expect(assertSuperAdmin()).resolves.toMatchObject({ access: "super_admin" });
    session.user = slack("daniel.levi@example.com");
    await expect(assertAdmin()).resolves.toMatchObject({ access: "admin" });
    await expect(assertSuperAdmin()).rejects.toThrow(/not_super_admin/);
    session.user = slack("yosef.katz@example.com");
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    await expect(assertFulfilment()).resolves.toMatchObject({ access: "rewards_manager" });
  });

  it("admin_allowlist can't be read: nobody is an owner, one error is logged without any email, and roles still decide", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      db.owners = new Error(`connection refused while reading ${OWNER}`);
      session.user = slack(OWNER);
      await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
      expect(error).toHaveBeenCalledTimes(1);
      const logged = error.mock.calls.flat().map(String).join(" ");
      expect(logged).toMatch(/admin_allowlist/);
      expect(logged).not.toContain("@");
      db.roles.set("tamar.bendavid@example.com", "super_admin");
      session.user = slack("tamar.bendavid@example.com");
      await expect(assertSuperAdmin()).resolves.toMatchObject({ access: "super_admin" });
    } finally {
      error.mockRestore();
    }
  });

  it("an owner whose own role is lower (member, admin) is still an owner", async () => {
    for (const role of ["member", "rewards_manager", "admin"] as const) {
      db.roles.set(OWNER, role);
      session.user = slack(OWNER);
      await expect(assertSuperAdmin(), role).resolves.toMatchObject({ access: "owner" });
    }
  });

  it("an owner's email that isn't verified, or a session that isn't a Slack sign-in, is refused", async () => {
    session.user = { id: "u2", email: OWNER, emailVerified: false, signInMethod: "slack" };
    await expect(assertAdmin()).rejects.toThrow(/unverified_email/);
    session.user = { id: "u2", email: OWNER, emailVerified: true, signInMethod: "other" };
    await expect(assertAdmin()).rejects.toThrow(/not_slack/);
    expect(db.ownerReads).toBe(0);
  });

  it("requireAdminPage sends a non-allowlisted user to /not-allowed", async () => {
    session.user = { id: "u1", email: "maya.cohen@example.com", emailVerified: true };
    await expect(requireAdminPage()).rejects.toThrow("REDIRECT:/not-allowed");
  });

  it("requireAdminPage sends signed-out visitors to sign in", async () => {
    await expect(requireAdminPage("/admin/people")).rejects.toThrow("REDIRECT:/login?next=%2Fadmin%2Fpeople");
  });

  it("requireAdminPage lets an owner through", async () => {
    session.user = { id: "u2", email: "owner-1@example.com", emailVerified: true };
    await expect(requireAdminPage()).resolves.toMatchObject({ email: "owner-1@example.com", access: "owner" });
  });

  it("requireAdminPage sends a member (signed in, on the team) to the admins-only page, still signed in", async () => {
    session.user = { id: "u1", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack", slackUserId: "U0MAYA" };
    await expect(requireAdminPage()).rejects.toThrow("REDIRECT:/not-allowed?reason=admin");
  });

  it("a session the Kudos gate refuses is sent to be signed out, from member and admin pages alike", async () => {
    session.state = { kind: "refused", reason: "wrong_workspace" };
    await expect(requireUserPage("/rewards")).rejects.toThrow("REDIRECT:/auth/refused");
    await expect(requireAdminPage("/admin/people")).rejects.toThrow("REDIRECT:/auth/refused");
    await expect(assertAdmin()).rejects.toBeInstanceOf(NotAdminError);
  });

  it("requireUserPage sends signed-out visitors to sign in, back to where they were going", async () => {
    await expect(requireUserPage("/rewards?tab=gift")).rejects.toThrow("REDIRECT:/login?next=%2Frewards%3Ftab%3Dgift");
  });

  it("requireUserPage lets a teammate through", async () => {
    session.user = { id: "u1", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack", slackUserId: "U0MAYA" };
    await expect(requireUserPage()).resolves.toMatchObject({ email: "maya.cohen@example.com" });
  });

  it("a session marked as another sign-in method never gets a page", async () => {
    session.user = { id: "u1", email: "owner-1@example.com", emailVerified: true, signInMethod: "other" };
    await expect(requireUserPage()).rejects.toThrow("REDIRECT:/auth/refused");
    await expect(requireAdminPage()).rejects.toThrow("REDIRECT:/not-allowed");
    await expect(assertAdmin()).rejects.toThrow(/not_slack/);
  });
});
