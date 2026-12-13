import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "./allowlist";
import type { SessionUser } from "./authorize";

const session = vi.hoisted(() => ({ user: null as SessionUser | null, state: null as { kind: "refused"; reason: string } | null }));

vi.mock("./session", () => ({ getSessionUser: async () => session.user, getSessionState: async () => session.state ?? (session.user ? { kind: "ok", user: session.user } : { kind: "signed_out" }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { assertAdmin, requireAdminPage, requireUserPage, NotAdminError } = await import("./guards");

describe("server-side admin guards", () => {
  beforeEach(() => {
    session.user = null;
    session.state = null;
  });

  it("assertAdmin refuses a non-allowlisted email (server actions + API routes)", async () => {
    session.user = { id: "u1", email: "maya.cohen@example.com", emailVerified: true };
    await expect(assertAdmin()).rejects.toBeInstanceOf(NotAdminError);
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
  });

  it("assertAdmin refuses signed-out callers", async () => {
    await expect(assertAdmin()).rejects.toThrow(/signed_out/);
  });

  it("assertAdmin allows an allowlisted admin", async () => {
    session.user = { id: "u2", email: ADMIN_EMAILS[2]!, emailVerified: true };
    await expect(assertAdmin()).resolves.toMatchObject({ email: ADMIN_EMAILS[2] });
  });

  it("requireAdminPage sends a non-allowlisted user to /not-allowed", async () => {
    session.user = { id: "u1", email: "maya.cohen@example.com", emailVerified: true };
    await expect(requireAdminPage()).rejects.toThrow("REDIRECT:/not-allowed");
  });

  it("requireAdminPage sends signed-out visitors to sign in", async () => {
    await expect(requireAdminPage("/admin/people")).rejects.toThrow("REDIRECT:/login?next=%2Fadmin%2Fpeople");
  });

  it("requireAdminPage lets an admin through", async () => {
    session.user = { id: "u2", email: ADMIN_EMAILS[0]!, emailVerified: true };
    await expect(requireAdminPage()).resolves.toMatchObject({ email: ADMIN_EMAILS[0] });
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
    session.user = { id: "u1", email: ADMIN_EMAILS[0]!, emailVerified: true, signInMethod: "other" };
    await expect(requireUserPage()).rejects.toThrow("REDIRECT:/auth/refused");
    await expect(requireAdminPage()).rejects.toThrow("REDIRECT:/not-allowed");
    await expect(assertAdmin()).rejects.toThrow(/not_slack/);
  });
});
