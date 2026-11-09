import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "./allowlist";
import type { SessionUser } from "./authorize";

const session = vi.hoisted(() => ({ user: null as SessionUser | null }));

vi.mock("./session", () => ({ getSessionUser: async () => session.user }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { assertAdmin, requireAdminPage, NotAdminError } = await import("./guards");

describe("server-side admin guards", () => {
  beforeEach(() => {
    session.user = null;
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
});
