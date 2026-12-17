/**
 * Owners come from the admin_allowlist table (the service role's read, getOwnerReader(); here the
 * in-memory store's `ownerEmails`, which mirrors the table), never from the code. Everything that
 * counted an owner before still does, and when the table is empty or can't be read nobody is an
 * owner while roles keep working.
 */
import { renderHtml } from "./render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { ensurePeople } from "@/lib/people/sync";
import { isKudosAdminPerson } from "@/lib/kudos/give";
import { listRedemptionAdmins, listRequestHandlers, requestHandlerBySlackId } from "@/lib/redemptions/notify";
import { handleSlashCommand } from "@/lib/slack/handlers";
import { HELP_COMMAND } from "@/lib/slack/ids";
import { commandParams, setup } from "./slack/fixtures";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  /** Which store the owner list was read through (it must be the service role's, getOwnerReader()). */
  ownerReads: 0,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ({
    listOwnerEmails: () => {
      ctx.ownerReads += 1;
      return ctx.store.listOwnerEmails();
    },
  }),
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const actions = await import("@/app/admin/actions");
const { assertAdmin, assertFulfilment, assertSuperAdmin, requireAdminPage } = await import("@/lib/auth/guards");
const { GET: reportGET } = await import("@/app/admin/export/report/route");
const { default: PeoplePage } = await import("@/app/admin/people/page");

const OWNER_EMAIL = PLACEHOLDER_OWNER_EMAILS[1]!;
const TAMAR = "tamar.bendavid@example.com";
const DANIEL = "daniel.levi@example.com";
const YOSEF = "yosef.katz@example.com";
const MAYA = "maya.cohen@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack", slackUserId: "U0TEST" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
const setRole = (email: string, role: string) => actions.setRoleAction(null, form({ personId: person(email).id, role }));
/** The admin_allowlist read fails (a network error, a missing service role key). */
const ownerReadFails = () => {
  ctx.store.listOwnerEmails = async () => {
    throw new Error("fetch failed");
  };
};

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  // An owner who is also a teammate in the directory (their own row's role: member).
  const maya = person(MAYA);
  ctx.store.people.push({ ...maya, id: "p-owner", email: OWNER_EMAIL, slackUserId: "U0OWNER", displayName: "Olive Owner", realName: "Olive Owner" });
  ctx.slack = new FakeSlackClient();
  ctx.ownerReads = 0;
  ctx.user = as(OWNER_EMAIL);
});

describe("1. an owner (an email in admin_allowlist) gets owner access", () => {
  it("admin pages and the super admin actions (roles, point limits), whatever their own role", async () => {
    expect(await assertAdmin()).toMatchObject({ email: OWNER_EMAIL, access: "owner" });
    expect(await assertSuperAdmin()).toMatchObject({ access: "owner" });
    expect(await requireAdminPage("/admin/people")).toMatchObject({ access: "owner" });
    // The owner list was read through the service role's reader, not the signed-in session.
    expect(ctx.ownerReads).toBeGreaterThan(0);
    // Role controls on Admin > People are for owners and super admins only.
    expect(await renderHtml(PeoplePage())).toContain('name="role"');
    expect(await setRole(DANIEL, "admin")).toMatchObject({ ok: true });
  });

  it("matches the table's email whatever its case (a padded row matches nobody, as in is_admin())", async () => {
    ctx.store.ownerEmails = [OWNER_EMAIL.toUpperCase()];
    ctx.user = as(OWNER_EMAIL.replace("owner", "OWNER"));
    expect(await assertSuperAdmin()).toMatchObject({ access: "owner" });
    ctx.store.ownerEmails = [` ${OWNER_EMAIL} `];
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
  });

  it("an owner who lowers their own role keeps owner access", async () => {
    expect(await setRole(OWNER_EMAIL, "super_admin")).toMatchObject({ ok: true });
    expect(await setRole(OWNER_EMAIL, "member")).toMatchObject({ ok: true });
    expect(await assertSuperAdmin()).toMatchObject({ access: "owner" });
  });

  it("taken out of the table, they're no longer an owner (their role decides)", async () => {
    ctx.store.ownerEmails = PLACEHOLDER_OWNER_EMAILS.filter((e) => e !== OWNER_EMAIL);
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    await ctx.store.setRole("p-owner", "admin");
    expect(await assertAdmin()).toMatchObject({ access: "admin" });
    await expect(assertSuperAdmin()).rejects.toThrow(/not_super_admin/);
  });
});

describe("2 and 3. roles keep today's access, with or without owners", () => {
  async function rolesWork() {
    await ctx.store.setRole(person(TAMAR).id, "super_admin");
    await ctx.store.setRole(person(DANIEL).id, "admin");
    await ctx.store.setRole(person(YOSEF).id, "rewards_manager");
    ctx.user = as(TAMAR);
    expect(await assertSuperAdmin()).toMatchObject({ access: "super_admin" });
    ctx.user = as(DANIEL);
    expect(await assertAdmin()).toMatchObject({ access: "admin" });
    await expect(assertSuperAdmin()).rejects.toThrow(/not_super_admin/);
    ctx.user = as(YOSEF);
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    expect(await assertFulfilment()).toMatchObject({ access: "rewards_manager" });
    ctx.user = as(MAYA);
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    await expect(requireAdminPage("/admin")).rejects.toThrow("REDIRECT:/not-allowed?reason=admin");
  }

  it("with owners", async () => {
    await rolesWork();
  });

  it("an empty admin_allowlist: nobody is an owner", async () => {
    ctx.store.ownerEmails = [];
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    await rolesWork();
  });

  it("admin_allowlist can't be read: nobody is an owner, one error is logged per read, never an email", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      ownerReadFails();
      await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls.flat().map(String).join(" ")).not.toContain("@");
      await rolesWork();
    } finally {
      error.mockRestore();
    }
  });
});

describe("4. the last super admin", () => {
  beforeEach(async () => {
    await ctx.store.setRole(person(TAMAR).id, "super_admin");
    ctx.user = as(TAMAR);
  });

  it("can't be removed while there are no owners (rows nobody can match, with stray spaces, count as none)", async () => {
    ctx.store.ownerEmails = [" owner-1@example.com "];
    expect(await setRole(TAMAR, "member")).toMatchObject({ ok: false, message: expect.stringContaining("is the last super admin") });
    ctx.store.ownerEmails = [];
    expect(await setRole(TAMAR, "admin")).toMatchObject({ ok: false, message: expect.stringContaining("is the last super admin") });
    expect(await setRole(TAMAR, "member")).toMatchObject({ ok: false, message: expect.stringContaining("is the last super admin") });
    expect((await ctx.store.getPersonGiving(person(TAMAR).id))?.role).toBe("super_admin");
  });

  it("can't be removed when the owner list can't be read (counted as no owners)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      ownerReadFails();
      expect(await setRole(TAMAR, "member")).toMatchObject({ ok: false, message: expect.stringContaining("is the last super admin") });
      expect((await ctx.store.getPersonGiving(person(TAMAR).id))?.role).toBe("super_admin");
    } finally {
      error.mockRestore();
    }
  });

  it("can be changed while an owner exists (the owners still manage roles)", async () => {
    expect(await setRole(TAMAR, "member")).toMatchObject({ ok: true });
  });
});

describe("5. reports, giving, request notifications and Slack count owners as admins", () => {
  it("the report's people sheet says owner for an email in the table, the counted role otherwise", async () => {
    const roleIn = async () => {
      const csv = await (await reportGET(new Request("https://kudos.example.com/admin/export/report?range=all&datasets=people&format=csv"))).text();
      const line = csv.split("\n").find((l) => l.includes(OWNER_EMAIL))!;
      return line.split(",")[5];
    };
    expect(await roleIn()).toBe("owner");
    ctx.store.ownerEmails = [];
    await ctx.store.setRole(person(TAMAR).id, "super_admin");
    ctx.user = as(TAMAR);
    expect(await roleIn()).toBe("member");
  });

  it("admins-only kudos types, request handlers and Slack approvals: an owner counts while in the table", async () => {
    const owner = person(OWNER_EMAIL);
    expect(await isKudosAdminPerson(ctx.store, owner)).toBe(true);
    expect((await listRequestHandlers(ctx.store)).map((p) => p.id)).toContain("p-owner");
    expect((await listRedemptionAdmins(ctx.store)).map((p) => p.id)).toContain("p-owner");
    expect((await requestHandlerBySlackId(ctx.store, "U0OWNER"))?.id).toBe("p-owner");
    ctx.store.ownerEmails = [];
    expect(await isKudosAdminPerson(ctx.store, owner)).toBe(false);
    expect((await listRequestHandlers(ctx.store)).map((p) => p.id)).not.toContain("p-owner");
    expect((await listRedemptionAdmins(ctx.store)).map((p) => p.id)).not.toContain("p-owner");
    expect(await requestHandlerBySlackId(ctx.store, "U0OWNER")).toBeNull();
  });

  it("a read that fails counts nobody as an owner there too (fail closed)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      ownerReadFails();
      expect(await isKudosAdminPerson(ctx.store, person(OWNER_EMAIL))).toBe(false);
      expect((await listRequestHandlers(ctx.store)).map((p) => p.id)).not.toContain("p-owner");
    } finally {
      error.mockRestore();
    }
  });

  it("/kudos-help offers Kudos admin to an owner, and not once they're out of the table", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
    try {
      const slackCtx = setup();
      slackCtx.slack.users.push({ id: "U0OWNER", profile: { email: OWNER_EMAIL, display_name: "Owner", real_name: "Olive Owner" } });
      await ensurePeople(slackCtx.deps, ["U0OWNER"]);
      const help = async () => ((await (await handleSlashCommand(slackCtx.deps, commandParams(HELP_COMMAND, "", "U0OWNER"))).json()) as { text: string }).text;
      expect(await help()).toContain("Open Kudos admin");
      slackCtx.store.ownerEmails = [];
      expect(await help()).not.toContain("Open Kudos admin");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("6. demo mode has a demo owner, with no real email", () => {
  it("a new in-memory store (demo mode, the unit tests) starts with the fresh database's placeholders", async () => {
    expect(await new MemoryStore().listOwnerEmails()).toEqual(["owner-1@example.com", "owner-2@example.com", "owner-3@example.com"]);
    for (const email of PLACEHOLDER_OWNER_EMAILS) expect(email).toMatch(/^owner-\d@example\.com$/);
  });
});
