import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authorizeAdmin } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Person } from "@/lib/domain/types";

type FakeAuthUser = {
  id: string;
  email: string;
  email_confirmed_at: string | null;
  app_metadata?: { provider?: string; providers?: string[] };
  user_metadata?: Record<string, unknown>;
  identities?: { id: string; provider: string; identity_data: Record<string, unknown> }[];
};

const ctx = vi.hoisted(() => ({
  realUser: null as FakeAuthUser | null,
  oauthCalls: 0,
  lastOAuth: null as { provider?: string; options?: { redirectTo?: string } } | null,
  /** What the directory has for the sign-in (rosterCandidates()), and Kudos' workspace. */
  roster: [] as Person[],
  team: "T0KUDOS" as string | null,
}));

// Supabase clients are tagged so the tests can see which one a store was built on.
vi.mock("@/lib/supabase/server", () => ({
  createUserSupabase: async () => ({
    kind: "user",
    auth: {
      getUser: async () =>
        ctx.realUser
          ? { data: { user: ctx.realUser }, error: null }
          : { data: { user: null }, error: new Error("Auth session missing!") },
      signInWithOAuth: async (args: { provider?: string; options?: { redirectTo?: string } }) => {
        ctx.oauthCalls++;
        ctx.lastOAuth = args;
        return { data: { url: "https://accounts.example.com/oauth" }, error: null };
      },
    },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ kind: "service" }) }));
vi.mock("@/lib/auth/roster", () => ({ rosterCandidates: async () => ctx.roster }));
vi.mock("@/lib/auth/workspace", () => ({ signInWorkspaceTeamId: async () => ctx.team }));
vi.mock("@/lib/data/supabase-store", () => ({
  SupabaseStore: class {
    constructor(readonly db: { kind: string }) {}
  },
}));
// A spoofable Host header: deployed, sign-in must never use it.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "evil.example", "x-forwarded-host": "evil.example" }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { getSessionState, getSessionUser } = await import("@/lib/auth/session");
const { getUserStore, getPointsWriter } = await import("@/lib/data");
const { default: LoginPage } = await import("@/app/login/page");
const { signInWithSlack } = await import("@/app/login/actions");
const { default: RootLayout } = await import("@/app/layout");

const slackIdentity = (email: string, team: string | null = "T0KUDOS", userId = "U0MAYA") => ({
  id: userId,
  provider: "slack_oidc",
  identity_data: { sub: userId, provider_id: userId, email, email_verified: true, custom_claims: { "https://slack.com/team_id": team } },
});

// Who visitors count as on staging: a fake owner (the init migration's placeholder), never a real address.
const STAND_IN = "owner-1@example.com";

const REAL_USER: FakeAuthUser = {
  id: "6f1c2a9e-1111-4b2b-9c3d-000000000001",
  email: "maya.cohen@example.com",
  email_confirmed_at: "2026-11-01T08:00:00Z",
  app_metadata: { provider: "slack_oidc", providers: ["slack_oidc"] },
  identities: [slackIdentity("maya.cohen@example.com")],
};

const MAYA: Person = {
  id: "p-maya",
  slackUserId: "U0MAYA",
  email: "maya.cohen@example.com",
  displayName: "Maya",
  realName: "Maya Cohen",
  avatarUrl: null,
  title: null,
  isActive: true,
  isBot: false,
  isGuest: false,
  slackTeamId: "T0KUDOS",
};
const SIGNED_IN_MAYA = { id: REAL_USER.id, email: REAL_USER.email, emailVerified: true, signInMethod: "slack", slackUserId: "U0MAYA" };

async function storeClientKind(): Promise<string> {
  const store = (await getUserStore()) as unknown as { db?: { kind: string } };
  return store instanceof MemoryStore ? "memory" : store.db!.kind;
}

const loginPage = (searchParams: { next?: string } = {}) => LoginPage({ searchParams: Promise.resolve(searchParams) });

function signInForm(next: string) {
  const fd = new FormData();
  fd.set("next", next);
  return fd;
}

const banner = () => renderToStaticMarkup(RootLayout({ children: "page" }));

beforeEach(() => {
  ctx.realUser = null;
  ctx.oauthCalls = 0;
  ctx.lastOAuth = null;
  ctx.roster = [MAYA];
  ctx.team = "T0KUDOS";
  // A deployed production build, unless a test says otherwise.
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("KUDOS_DEMO_MODE", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "");
  vi.stubEnv("KUDOS_ENVIRONMENT", "");
  vi.stubEnv("KUDOS_PRODUCTION_HOSTS", "");
  // A deployed build always has its site URL (sign-in needs it there, F27).
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
});

afterEach(() => vi.unstubAllEnvs());

describe("open access off (the default): sign-in is required", () => {
  it("a visitor without a session is signed out", async () => {
    expect(await getSessionUser()).toBeNull();
  });

  it("a real Slack session of a teammate is used", async () => {
    ctx.realUser = REAL_USER;
    expect(await getSessionUser()).toEqual(SIGNED_IN_MAYA);
  });

  it("data goes through the user's own RLS-scoped client", async () => {
    expect(await storeClientKind()).toBe("user");
  });

  it("points writes use the service role, because only it may run the points functions", async () => {
    const writer = (await getPointsWriter()) as unknown as { db: { kind: string } };
    expect(writer.db.kind).toBe("service");
  });

  it("the sign-in page is shown and the button starts Slack sign-in (never Google)", async () => {
    const html = renderToStaticMarkup(await loginPage());
    expect(html).toContain("Sign in with Slack");
    expect(html).not.toMatch(/google/i);
    await expect(signInWithSlack(signInForm("/"))).rejects.toThrow("REDIRECT:https://accounts.example.com/oauth");
    expect(ctx.oauthCalls).toBe(1);
    expect(ctx.lastOAuth?.provider).toBe("slack_oidc");
  });

  it("no staging banner", () => {
    expect(banner()).not.toContain("Staging: open access, no login");
  });
});

describe("open access on (KUDOS_OPEN_ACCESS=1, KUDOS_ENVIRONMENT=staging, KUDOS_OPEN_ACCESS_EMAIL) on a Vercel production build", () => {
  beforeEach(() => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", STAND_IN);
  });

  it("a visitor without a session is KUDOS_OPEN_ACCESS_EMAIL, with a verified email (an admin when that email is an owner's)", async () => {
    const user = await getSessionUser();
    expect(user).toEqual({ id: "open-access", email: STAND_IN, emailVerified: true });
    expect(authorizeAdmin(user, { owner: true }).ok).toBe(true);
  });

  it("KUDOS_OPEN_ACCESS_EMAIL picks who visitors count as", async () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", " Owner-2@Example.com ");
    expect(await getSessionUser()).toMatchObject({ email: "owner-2@example.com", emailVerified: true });
  });

  it("a real session still wins over the stand-in", async () => {
    ctx.realUser = REAL_USER;
    expect(await getSessionUser()).toEqual(SIGNED_IN_MAYA);
    expect(await storeClientKind()).toBe("user");
  });

  it("a real session the gate refuses gets nothing (not the stand-in) and is sent to be signed out", async () => {
    ctx.realUser = { ...REAL_USER, identities: [slackIdentity(REAL_USER.email, "T0OTHER")] };
    expect(await getSessionUser()).toBeNull();
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "wrong_workspace" });
    expect(await storeClientKind()).toBe("user");
  });

  it("the stand-in reads real Supabase data through the server-side service client", async () => {
    expect(await storeClientKind()).toBe("service");
  });

  it("points writes (redeem, approve, adjust) still go through the server-side service client", async () => {
    const writer = (await getPointsWriter()) as unknown as { db: { kind: string } };
    expect(writer.db.kind).toBe("service");
  });

  it("/login sends you home", async () => {
    await expect(loginPage()).rejects.toThrow(/^REDIRECT:\/$/);
  });

  it("the sign-in button never calls Slack", async () => {
    await expect(signInWithSlack(signInForm("/"))).rejects.toThrow(/^REDIRECT:\/$/);
    expect(ctx.oauthCalls).toBe(0);
  });

  it("every page shows the staging banner", () => {
    expect(banner()).toContain("Staging: open access, no login");
  });
});

describe("demo mode is unchanged", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("KUDOS_DEMO_MODE", "1");
  });

  it("still signs you in as the demo user on the in-memory fake data, even with open access on", async () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    expect(await getSessionUser()).toEqual({ id: "demo-user", email: "maya.cohen@example.com", emailVerified: true });
    expect(await storeClientKind()).toBe("memory");
  });

  it("still never runs on Vercel, so open access there uses real data", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", STAND_IN);
    expect(await getSessionUser()).toMatchObject({ id: "open-access" });
    expect(await storeClientKind()).toBe("service");
  });
});

describe("F2: open access is refused outside an explicit staging opt-in (fails closed to sign-in)", () => {
  beforeEach(() => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  async function expectSignInRequired() {
    expect(await getSessionUser()).toBeNull();
    expect(await storeClientKind()).toBe("user");
    expect(banner()).not.toContain("Staging: open access, no login");
    await expect(signInWithSlack(signInForm("/"))).rejects.toThrow("REDIRECT:https://accounts.example.com/oauth");
    expect(ctx.lastOAuth?.provider).toBe("slack_oidc");
  }

  it("KUDOS_ENVIRONMENT=production", async () => {
    vi.stubEnv("KUDOS_ENVIRONMENT", "production");
    await expectSignInRequired();
  });

  it("KUDOS_ENVIRONMENT unset on Vercel (the flag alone is no longer enough)", async () => {
    await expectSignInRequired();
  });

  it("the site URL is a configured production host, even when it says staging", async () => {
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_PRODUCTION_HOSTS", "kudos.example.com, www.kudos.example.com");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://KUDOS.example.com/");
    await expectSignInRequired();
  });

  it("no KUDOS_OPEN_ACCESS_EMAIL (unset or blank: there's no default), even on staging", async () => {
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    for (const email of ["", "   "]) {
      vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", email);
      await expectSignInRequired();
    }
  });

  it("any other KUDOS_ENVIRONMENT value", async () => {
    vi.stubEnv("KUDOS_ENVIRONMENT", "prod");
    await expectSignInRequired();
  });

  it("a staging site URL that isn't a production host is allowed", async () => {
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_PRODUCTION_HOSTS", "kudos.example.com");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", STAND_IN);
    expect(await getSessionUser()).toMatchObject({ id: "open-access" });
  });
});

describe("only Slack sign-ins count (the Kudos gate, src/lib/auth/slack-gate.ts)", () => {
  it("a session from another sign-in method (no Slack identity) is refused and gets nothing, even an owner's", async () => {
    for (const provider of ["google", "email"]) {
      ctx.realUser = { ...REAL_USER, email: STAND_IN, app_metadata: { provider, providers: [provider] }, identities: [] };
      expect(await getSessionUser()).toBeNull();
      expect(await getSessionState()).toEqual({ kind: "refused", reason: "not_slack" });
      await expect(loginPage()).rejects.toThrow(/^REDIRECT:\/auth\/refused$/);
    }
  });

  it("a Google identity Supabase linked next to the Slack one doesn't get in the way", async () => {
    ctx.realUser = {
      ...REAL_USER,
      app_metadata: { provider: "google", providers: ["google", "slack_oidc"] },
      identities: [{ id: "g-1", provider: "google", identity_data: { email: REAL_USER.email, email_verified: true } }, slackIdentity(REAL_USER.email)],
    };
    expect(await getSessionUser()).toEqual(SIGNED_IN_MAYA);
  });

  it("the workspace comes from the identity Supabase Auth wrote, never the user's own metadata", async () => {
    ctx.realUser = {
      ...REAL_USER,
      identities: [slackIdentity(REAL_USER.email, "T0OTHER")],
      user_metadata: { custom_claims: { "https://slack.com/team_id": "T0KUDOS" }, email_verified: true },
    };
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "wrong_workspace" });
  });

  it("someone who left (deactivated in Slack) is refused", async () => {
    ctx.realUser = REAL_USER;
    ctx.roster = [{ ...MAYA, isActive: false }];
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "not_on_team" });
    expect(await getSessionUser()).toBeNull();
  });

  it("no known workspace (no KUDOS_SLACK_TEAM_ID, auth.test didn't answer): everyone is refused", async () => {
    ctx.realUser = REAL_USER;
    ctx.team = null;
    expect(await getSessionState()).toEqual({ kind: "refused", reason: "unknown_workspace" });
  });

  it("the staging stand-in is unaffected", async () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", STAND_IN);
    const user = await getSessionUser();
    expect(user?.signInMethod).toBeUndefined();
    expect(authorizeAdmin(user, { owner: true }).ok).toBe(true);
  });
});

describe("F27: the OAuth return address in deployed environments", () => {
  it("on Vercel it's always NEXT_PUBLIC_SITE_URL, never the request's Host", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com/");
    await expect(signInWithSlack(signInForm("/prizes"))).rejects.toThrow(/^REDIRECT:https:\/\/accounts\.example\.com\/oauth$/);
    expect(ctx.lastOAuth?.options?.redirectTo).toBe("https://kudos.example.com/auth/callback?next=%2Fprizes");
  });

  it("local development (not on Vercel) may fall back to the request's host", async () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    await expect(signInWithSlack(signInForm("/"))).rejects.toThrow(/^REDIRECT:https:\/\/accounts/);
    expect(ctx.lastOAuth?.options?.redirectTo).toBe("https://evil.example/auth/callback?next=%2F");
  });

  it("on Vercel without NEXT_PUBLIC_SITE_URL sign-in stops with a clear message (no Slack call)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    await expect(signInWithSlack(signInForm("/"))).rejects.toThrow(/^REDIRECT:\/login\?error=site_url$/);
    expect(ctx.oauthCalls).toBe(0);
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ error: "site_url" }) }));
    expect(html).toContain("the site address (NEXT_PUBLIC_SITE_URL) is missing");
  });
});
