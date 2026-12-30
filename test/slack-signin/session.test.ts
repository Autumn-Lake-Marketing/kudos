import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Person } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";

/**
 * Slack sign-in steps 3, 4 and 6, through the real session, guards, sign-in callback, /auth/refused
 * and an admin export route: only Supabase (a fake client whose SupabaseStore is one in-memory
 * store) and Slack's auth.test (fetch) are stand-ins.
 */
type FakeUser = {
  id: string;
  email: string | null;
  email_confirmed_at: string | null;
  app_metadata: { provider?: string; providers?: string[] };
  user_metadata?: Record<string, unknown>;
  identities: { id: string; provider: string; identity_data: Record<string, unknown> }[];
};

const ctx = vi.hoisted(() => ({
  user: null as FakeUser | null,
  store: null as unknown as MemoryStore,
  /** Which Supabase client each SupabaseStore was made with ("user" / "service"). */
  storeClients: [] as string[],
  signOuts: 0,
  /** The scope each sign-out asked for ("global" when none was given). */
  signOutScopes: [] as string[],
  exchanged: [] as string[],
  exchangeFails: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createUserSupabase: async () => ({
    kind: "user",
    auth: {
      getUser: async () => (ctx.user ? { data: { user: ctx.user }, error: null } : { data: { user: null }, error: new Error("Auth session missing!") }),
      exchangeCodeForSession: async (code: string) => {
        ctx.exchanged.push(code);
        return ctx.exchangeFails || !ctx.user ? { data: { user: null, session: null }, error: new Error("invalid grant") } : { data: { user: ctx.user, session: {} }, error: null };
      },
      signOut: async (options?: { scope?: string }) => {
        ctx.signOuts++;
        ctx.signOutScopes.push(options?.scope ?? "global");
        ctx.user = null;
        return { error: null };
      },
    },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ kind: "service" }) }));
vi.mock("@/lib/data/supabase-store", () => ({
  SupabaseStore: class {
    constructor(db: { kind: string }) {
      ctx.storeClients.push(db.kind);
      return ctx.store;
    }
  },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { getSessionState, getSessionUser } = await import("@/lib/auth/session");
const { assertAdmin, assertSuperAdmin, requireAdminPage, requireUserPage } = await import("@/lib/auth/guards");
const { GET: callback } = await import("@/app/auth/callback/route");
const { GET: refused } = await import("@/app/auth/refused/route");
const { GET: exportKudos } = await import("@/app/admin/export/route");
const { GET: exportLedger } = await import("@/app/admin/export/ledger/route");
const { default: AdminLayout } = await import("@/app/admin/layout");
const { default: NotAllowedPage } = await import("@/app/not-allowed/page");

const TEAM = "T0KUDOS";
const MEMBER = "member.one@example.com";
const ADMIN = "admin.one@example.com";
const OWNER = PLACEHOLDER_OWNER_EMAILS[0]!;

const teammate = (id: string, email: string, slackUserId: string, over: Partial<Person> = {}): Person => ({
  id,
  slackUserId,
  email,
  displayName: id,
  realName: id,
  avatarUrl: null,
  title: null,
  isActive: true,
  isBot: false,
  isGuest: false,
  slackTeamId: TEAM,
  ...over,
});

/** A Supabase account signed in with Slack (unless `identities` says otherwise). */
function slackUser(email: string, slackUserId: string, over: { team?: string | null; verified?: boolean; slackEmail?: string; confirmed?: boolean } = {}): FakeUser {
  return {
    id: `acct-${slackUserId}`,
    email,
    email_confirmed_at: over.confirmed === false ? null : "2026-12-01T08:00:00Z",
    app_metadata: { provider: "slack_oidc", providers: ["slack_oidc"] },
    identities: [
      {
        id: slackUserId,
        provider: "slack_oidc",
        identity_data: {
          sub: slackUserId,
          provider_id: slackUserId,
          email: over.slackEmail ?? email,
          email_verified: over.verified ?? true,
          custom_claims: { "https://slack.com/team_id": over.team === undefined ? TEAM : over.team },
        },
      },
    ],
  };
}
const googleUser = (email: string): FakeUser => ({
  id: "acct-google",
  email,
  email_confirmed_at: "2026-12-01T08:00:00Z",
  app_metadata: { provider: "google", providers: ["google"] },
  identities: [{ id: "g-1", provider: "google", identity_data: { sub: "g-1", email, email_verified: true } }],
});

const request = (path: string) => new NextRequest(`https://kudos.example.com${path}`);
const location = (res: Response) => res.headers.get("location");
const notAllowedHtml = async (reason?: string) => renderToStaticMarkup(await NotAllowedPage({ searchParams: Promise.resolve(reason ? { reason } : {}) }));

beforeEach(async () => {
  ctx.user = null;
  ctx.storeClients = [];
  ctx.signOuts = 0;
  ctx.signOutScopes = [];
  ctx.exchanged = [];
  ctx.exchangeFails = false;
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.store.people.push(
    teammate("p-member", MEMBER, "U0MEMBER"),
    teammate("p-admin", ADMIN, "U0ADMIN"),
    teammate("p-owner", OWNER, "U0OWNER"),
    teammate("p-gone", "gone.person@example.com", "U0GONE", { isActive: false }),
    teammate("p-guest", "guest.person@example.com", "U0GUEST", { isGuest: true }),
    teammate("p-bot", "bot.person@example.com", "U0BOT", { isBot: true }),
  );
  await ctx.store.setRole("p-admin", "admin");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("KUDOS_DEMO_MODE", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "");
  vi.stubEnv("KUDOS_ENVIRONMENT", "");
  vi.stubEnv("KUDOS_PRODUCTION_HOSTS", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
  vi.stubEnv("KUDOS_SLACK_TEAM_ID", TEAM);
  vi.stubEnv("SLACK_BOT_TOKEN", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the session: only a Slack sign-in from our workspace, by a teammate on the team", () => {
  it("a teammate's Slack sign-in is a signed-in user, read through their own client", async () => {
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    expect(await getSessionUser()).toEqual({ id: "acct-U0MEMBER", email: MEMBER, emailVerified: true, signInMethod: "slack", slackUserId: "U0MEMBER" });
    expect(ctx.storeClients).toEqual(["user"]);
  });

  it("matched by Slack user id, they're the directory's teammate: its email, even if Slack's is newer", async () => {
    const row = ctx.store.people.find((p) => p.id === "p-member")!;
    row.email = "member.old@example.com";
    ctx.user = slackUser("member.new@example.com", "U0MEMBER");
    expect(await getSessionUser()).toEqual({ id: "acct-U0MEMBER", email: "member.old@example.com", emailVerified: true, signInMethod: "slack", slackUserId: "U0MEMBER" });
  });

  it("a directory row the Slack sync hasn't given a workspace doesn't count yet", async () => {
    ctx.store.people.find((p) => p.id === "p-member")!.slackTeamId = null;
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "not_on_team" });
  });

  it("signed out is signed out", async () => {
    expect(await getSessionState()).toEqual({ kind: "signed_out" });
    expect(await getSessionUser()).toBeNull();
  });

  it.each([
    ["a Google sign-in", () => googleUser(MEMBER), "not_slack"],
    ["an email sign-up", () => ({ ...googleUser(MEMBER), app_metadata: { provider: "email" }, identities: [] }), "not_slack"],
    ["an email Slack didn't verify", () => slackUser(MEMBER, "U0MEMBER", { verified: false }), "unverified_email"],
    ["an account Supabase didn't confirm", () => slackUser(MEMBER, "U0MEMBER", { confirmed: false }), "unverified_email"],
    ["an account email that isn't the Slack one", () => slackUser(MEMBER, "U0MEMBER", { slackEmail: ADMIN }), "unverified_email"],
    ["another workspace", () => slackUser(MEMBER, "U0MEMBER", { team: "T0OTHER" }), "wrong_workspace"],
    ["no workspace in the sign-in", () => slackUser(MEMBER, "U0MEMBER", { team: null }), "wrong_workspace"],
    ["someone not in the directory", () => slackUser("stranger@example.com", "U0STRANGER"), "not_on_team"],
    ["someone who left (deactivated)", () => slackUser("gone.person@example.com", "U0GONE"), "not_on_team"],
    ["a guest", () => slackUser("guest.person@example.com", "U0GUEST"), "not_on_team"],
    ["a bot", () => slackUser("bot.person@example.com", "U0BOT"), "not_on_team"],
  ] as const)("refuses %s", async (_label, make, reason) => {
    ctx.user = make() as FakeUser;
    expect(await getSessionState()).toEqual({ kind: "refused", reason });
    expect(await getSessionUser()).toBeNull();
    await expect(requireUserPage("/rewards")).rejects.toThrow("REDIRECT:/auth/refused");
    await expect(assertAdmin()).rejects.toThrow("Admin access required");
  });

  it("an owner on the allowlist who isn't on the team is refused too", async () => {
    ctx.store.people = ctx.store.people.filter((p) => p.email !== OWNER);
    ctx.user = slackUser(OWNER, "U0OWNER");
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "not_on_team" });
  });

  it("the team in the user's own metadata changes nothing (only the identity Supabase wrote counts)", async () => {
    ctx.user = { ...slackUser(MEMBER, "U0MEMBER", { team: "T0OTHER" }), user_metadata: { custom_claims: { "https://slack.com/team_id": TEAM }, email_verified: true } };
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "wrong_workspace" });
  });

  it("a sign-in that isn't Slack never reads the directory or asks Slack", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    ctx.user = googleUser(OWNER);
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "not_slack" });
    expect(ctx.storeClients).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Kudos' workspace: KUDOS_SLACK_TEAM_ID, else the bot's own (auth.test), else nobody", () => {
  const authTest = (answer: () => Promise<Response>) => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toBe("https://slack.com/api/auth.test");
      return answer();
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const ok = (team: string) => async () => new Response(JSON.stringify({ ok: true, team_id: team }), { status: 200 });

  it("the setting wins: Slack isn't asked", async () => {
    const fetchMock = authTest(ok("T0ELSE"));
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    expect((await getSessionState()).kind).toBe("ok");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("without it, the bot's workspace (asked once, then kept)", async () => {
    vi.stubEnv("KUDOS_SLACK_TEAM_ID", "");
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test-once");
    const fetchMock = authTest(ok(TEAM));
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    expect((await getSessionState()).kind).toBe("ok");
    expect((await getSessionState()).kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Signed in to another workspace than the bot's: refused.
    ctx.user = slackUser(MEMBER, "U0MEMBER", { team: "T0OTHER" });
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "wrong_workspace" });
  });

  it("neither the setting nor a bot token: everyone is refused (the setup page)", async () => {
    vi.stubEnv("KUDOS_SLACK_TEAM_ID", "");
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "unknown_workspace" });
  });

  it("Slack fails or says nothing: the request fails, nobody is signed out, and Slack is asked again next time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("KUDOS_SLACK_TEAM_ID", "");
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test-retry");
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    authTest(async () => new Response(JSON.stringify({ ok: false, error: "invalid_auth" }), { status: 200 }));
    await expect(getSessionState()).rejects.toThrow(/auth\.test/);
    authTest(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(getSessionState()).rejects.toThrow(/no_team_id/);
    authTest(async () => {
      throw new Error("network down");
    });
    await expect(getSessionState()).rejects.toThrow("network down");
    // A page's trip to /auth/refused fails the same way: the teammate stays signed in.
    await expect(refused(request("/auth/refused"))).rejects.toThrow("network down");
    expect(ctx.signOuts).toBe(0);
    // A fresh sign-in can't be checked: no session is kept, try again.
    expect(location(await callback(request("/auth/callback?code=abc")))).toBe("https://kudos.example.com/login?error=check");
    expect(ctx.signOutScopes).toEqual(["local"]);
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    const fetchMock = authTest(ok(TEAM));
    expect((await getSessionState()).kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the sign-in callback runs the gate right away", () => {
  it("a teammate goes where they were going", async () => {
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    const res = await callback(request("/auth/callback?code=abc&next=%2Frewards%3Ftab%3Dgift"));
    expect(location(res)).toBe("https://kudos.example.com/rewards?tab=gift");
    expect(ctx.exchanged).toEqual(["abc"]);
    expect(ctx.signOuts).toBe(0);
  });

  it("a refused account is signed out of this browser only (its other sessions are refused anyway)", async () => {
    ctx.user = slackUser(MEMBER, "U0MEMBER", { team: "T0OTHER" });
    await callback(request("/auth/callback?code=abc"));
    expect(ctx.signOutScopes).toEqual(["local"]);
  });

  it.each([
    ["a Google sign-in (another provider)", () => googleUser(MEMBER), "/not-allowed"],
    ["another workspace", () => slackUser(MEMBER, "U0MEMBER", { team: "T0OTHER" }), "/not-allowed"],
    ["not on the team", () => slackUser("stranger@example.com", "U0STRANGER"), "/not-allowed"],
    ["deactivated", () => slackUser("gone.person@example.com", "U0GONE"), "/not-allowed"],
  ] as const)("%s is signed out again and shown \"You're not on the Kudos team\"", async (_label, make, path) => {
    ctx.user = make() as FakeUser;
    const res = await callback(request("/auth/callback?code=abc&next=%2Fadmin"));
    expect(location(res)).toBe(`https://kudos.example.com${path}`);
    expect(ctx.signOuts).toBe(1);
  });

  it("no known workspace: signed out, \"Sign-in isn't set up yet\"", async () => {
    vi.stubEnv("KUDOS_SLACK_TEAM_ID", "");
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    expect(location(await callback(request("/auth/callback?code=abc")))).toBe("https://kudos.example.com/not-allowed?reason=setup");
    expect(ctx.signOuts).toBe(1);
  });

  it("no code, or a code that doesn't exchange: back to sign-in with an error, nobody let in", async () => {
    expect(location(await callback(request("/auth/callback?error=access_denied")))).toBe("https://kudos.example.com/login?error=missing_code");
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    ctx.exchangeFails = true;
    expect(location(await callback(request("/auth/callback?code=abc")))).toBe("https://kudos.example.com/login?error=exchange");
  });

  it("never redirects off the site", async () => {
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
      expect(location(await callback(request(`/auth/callback?code=abc&next=${encodeURIComponent(next)}`)))).toBe("https://kudos.example.com/");
    }
  });
});

describe("/auth/refused signs out only a session the gate refuses", () => {
  it("a refused session is signed out and shown the team page", async () => {
    ctx.user = slackUser(MEMBER, "U0MEMBER", { team: "T0OTHER" });
    const res = await refused(request("/auth/refused"));
    expect(res.status).toBe(303);
    expect(location(res)).toBe("https://kudos.example.com/not-allowed");
    expect(ctx.signOuts).toBe(1);
  });

  it("signs out this browser's session only", async () => {
    ctx.user = googleUser(MEMBER);
    await refused(request("/auth/refused"));
    expect(ctx.signOutScopes).toEqual(["local"]);
  });

  it("with staging open access on, a refused session is signed out and goes home (as the stand-in)", async () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", OWNER);
    ctx.user = googleUser(OWNER);
    expect(location(await refused(request("/auth/refused")))).toBe("https://kudos.example.com/");
    expect(ctx.signOuts).toBe(1);
  });

  it("a teammate who lands there (a link, a stale tab) stays signed in and goes home", async () => {
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    expect(location(await refused(request("/auth/refused")))).toBe("https://kudos.example.com/");
    expect(ctx.signOuts).toBe(0);
  });

  it("nobody signed in: just the page", async () => {
    expect(location(await refused(request("/auth/refused")))).toBe("https://kudos.example.com/not-allowed");
    expect(ctx.signOuts).toBe(0);
  });

  it("the pages say why", async () => {
    expect(await notAllowedHtml()).toContain("You&#x27;re not on the Kudos team");
    expect(await notAllowedHtml()).toContain('href="/login"');
    expect(await notAllowedHtml("admin")).toContain("Admins only");
    expect(await notAllowedHtml("setup")).toContain("Sign-in isn&#x27;t set up yet");
    expect(await notAllowedHtml("anything-else")).toContain("You&#x27;re not on the Kudos team");
  });
});

describe("admin: owners, admins and super admins only (pages, actions and routes)", () => {
  it("signed out: admin pages go to sign-in, admin routes answer 403", async () => {
    await expect(requireAdminPage("/admin/people")).rejects.toThrow("REDIRECT:/login?next=%2Fadmin%2Fpeople");
    await expect(AdminLayout({ children: null })).rejects.toThrow("REDIRECT:/login?next=%2Fadmin");
    expect((await exportKudos(new Request("https://kudos.example.com/admin/export"))).status).toBe(403);
  });

  it("a member: admin pages go to \"Admins only\" (still signed in), actions throw, routes answer 403", async () => {
    ctx.user = slackUser(MEMBER, "U0MEMBER");
    await expect(requireAdminPage("/admin/people")).rejects.toThrow("REDIRECT:/not-allowed?reason=admin");
    await expect(AdminLayout({ children: null })).rejects.toThrow("REDIRECT:/not-allowed?reason=admin");
    await expect(assertAdmin()).rejects.toThrow(/not_allowlisted/);
    expect((await exportKudos(new Request("https://kudos.example.com/admin/export"))).status).toBe(403);
    expect((await exportLedger()).status).toBe(403);
    expect(ctx.signOuts).toBe(0);
  });

  it("a refused session: admin pages send it to be signed out, routes answer 403", async () => {
    ctx.user = slackUser(ADMIN, "U0ADMIN", { team: "T0OTHER" });
    await expect(requireAdminPage("/admin/people")).rejects.toThrow("REDIRECT:/auth/refused");
    expect((await exportKudos(new Request("https://kudos.example.com/admin/export"))).status).toBe(403);
  });

  it("a teammate with the Admin role is let in (not to the super admin actions)", async () => {
    ctx.user = slackUser(ADMIN, "U0ADMIN");
    await expect(requireAdminPage("/admin/people")).resolves.toMatchObject({ email: ADMIN, access: "admin" });
    await expect(assertAdmin()).resolves.toMatchObject({ access: "admin" });
    await expect(assertSuperAdmin()).rejects.toThrow(/not_super_admin/);
    const res = await exportKudos(new Request("https://kudos.example.com/admin/export"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
  });

  it("an owner on the team is let in with super admin rights", async () => {
    ctx.user = slackUser(OWNER, "U0OWNER");
    await expect(requireAdminPage()).resolves.toMatchObject({ email: OWNER, access: "owner" });
    await expect(assertSuperAdmin()).resolves.toMatchObject({ access: "owner" });
  });

  it("an owner's Google sign-in is no way in", async () => {
    ctx.user = googleUser(OWNER);
    await expect(requireAdminPage()).rejects.toThrow("REDIRECT:/auth/refused");
    await expect(assertAdmin()).rejects.toThrow(/signed_out/);
    expect((await exportKudos(new Request("https://kudos.example.com/admin/export"))).status).toBe(403);
  });
});

describe("staging open access is guarded as before", () => {
  it("on staging without KUDOS_OPEN_ACCESS_EMAIL (no default any more), sign-in is required", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "");
    expect(await getSessionUser()).toBeNull();
    await expect(requireAdminPage("/admin")).rejects.toThrow("REDIRECT:/login?next=%2Fadmin");
  });

  it("on staging, a visitor with no session is the stand-in admin", async () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", OWNER);
    await expect(requireAdminPage()).resolves.toMatchObject({ id: "open-access", access: "owner" });
  });

  it("refused in production: sign-in required (a page goes to sign-in, a route answers 403)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "production");
    expect(await getSessionUser()).toBeNull();
    await expect(requireAdminPage("/admin")).rejects.toThrow("REDIRECT:/login?next=%2Fadmin");
    expect((await exportKudos(new Request("https://kudos.example.com/admin/export"))).status).toBe(403);
  });

  it("a refused real session never becomes the stand-in, even on staging", async () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", OWNER);
    ctx.user = googleUser(OWNER);
    expect(await getSessionUser()).toBeNull();
    await expect(requireAdminPage()).rejects.toThrow("REDIRECT:/auth/refused");
  });
});
