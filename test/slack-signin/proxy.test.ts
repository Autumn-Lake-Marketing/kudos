import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPublicPath, isRouteHandlerPath } from "@/lib/auth/public-paths";
import { ROOT_TITLE } from "@/lib/meta/titles";

/**
 * Slack sign-in step 4: the proxy sends a signed-out visitor of any page that isn't public to
 * /login?next=<where they were going>. The server guards still decide everything else.
 */
const ctx = vi.hoisted(() => ({ user: null as { id: string } | null, refreshed: [] as { name: string; value: string }[] }));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: { setAll: (c: { name: string; value: string; options: object }[], h: Record<string, string>) => void } }) => ({
    auth: {
      getUser: async () => {
        // Like a refresh that rewrites (or clears) the auth cookie on the way.
        if (ctx.refreshed.length) options.cookies.setAll(ctx.refreshed.map((c) => ({ ...c, options: { path: "/" } })), {});
        return ctx.user ? { data: { user: ctx.user }, error: null } : { data: { user: null }, error: new Error("Auth session missing!") };
      },
    },
  }),
}));

const { proxy, config } = await import("@/proxy");

const visit = (path: string, method = "GET") => proxy(new NextRequest(`https://kudos.example.com${path}`, { method }));
const loginFor = (path: string) => `https://kudos.example.com/login?next=${encodeURIComponent(path)}`;
const passes = (res: Response) => res.headers.get("x-middleware-next") === "1" && !res.headers.get("location");

beforeEach(() => {
  ctx.user = null;
  ctx.refreshed = [];
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.example.com");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("KUDOS_DEMO_MODE", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "");
  vi.stubEnv("KUDOS_ENVIRONMENT", "");
  vi.stubEnv("KUDOS_PRODUCTION_HOSTS", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
});
afterEach(() => vi.unstubAllEnvs());

describe("signed-out page visits go to sign-in, back to where they were going", () => {
  it.each(["/", "/rewards?tab=gift", "/leaderboard", "/me/celebrations", "/admin", "/admin/people", "/admin/recognition/qr-codes", "/admin/surveys/abc/results", "/admin/exports", "/does-not-exist"])(
    "%s",
    async (path) => {
      const res = await visit(path);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(loginFor(path));
    },
  );

  it("HEAD too; a refreshed (or cleared) cookie rides along on the redirect", async () => {
    ctx.refreshed = [{ name: "sb-project-auth-token", value: "" }];
    const res = await visit("/rewards", "HEAD");
    expect(res.headers.get("location")).toBe(loginFor("/rewards"));
    expect(res.headers.get("set-cookie")).toContain("sb-project-auth-token=");
  });

  it("route handlers answer for themselves (admin downloads say 403 to a signed-out caller), never a sign-in page", async () => {
    for (const p of ["/admin/export", "/admin/export?range=6m", "/admin/export/ledger", "/admin/export/report", "/admin/surveys/abc/export", "/admin/recognition/qr-codes/abc/qr.png", "/admin/recognition/qr-codes/abc/qr.svg"]) {
      expect(passes(await visit(p)), p).toBe(true);
    }
  });

  it("every route.ts in src/app is public or answers for itself; no page is taken for one", () => {
    const app = path.resolve(import.meta.dirname, "..", "..", "src", "app");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });
    const toPath = (file: string) =>
      `/${path.relative(app, path.dirname(file)).split(path.sep).filter((s) => !/^\(.*\)$/.test(s)).map((s) => s.replace(/^\[.*\]$/, "abc")).join("/")}`;
    const routes = walk(app).filter((f) => /\/route\.tsx?$/.test(f)).map(toPath);
    expect(routes.length).toBeGreaterThanOrEqual(20);
    for (const route of routes) expect(isPublicPath(route) || isRouteHandlerPath(route), route).toBe(true);
    for (const page of walk(app).filter((f) => /\/page\.tsx$/.test(f)).map(toPath)) {
      if (!isPublicPath(page)) expect(isRouteHandlerPath(page), page).toBe(false);
    }
  });

  it("a signed-in visitor goes on to the page (whose own guard runs the Kudos gate and the roles)", async () => {
    ctx.user = { id: "6f1c2a9e-1111-4b2b-9c3d-000000000001" };
    for (const path of ["/", "/admin/people", "/admin/export"]) expect(passes(await visit(path)), path).toBe(true);
  });

  it("server actions and other POSTs go on to their own checks (which refuse a signed-out caller)", async () => {
    expect(passes(await visit("/rewards", "POST"))).toBe(true);
    expect(passes(await visit("/admin/people", "POST"))).toBe(true);
  });
});

describe("what works with no session", () => {
  it.each([
    "/login",
    "/login?next=%2Fadmin",
    "/auth/callback?code=abc",
    "/auth/refused",
    "/not-allowed",
    "/not-allowed?reason=admin",
    "/q/AbCdEf0123456789",
    "/api/qr/AbCdEf0123456789/people",
    "/api/slack/events",
    "/api/cron/weekly-recap",
    "/api/cards/abc",
    "/_next/static/chunks/main.js",
    "/icon.svg",
    "/favicon.ico",
    "/kudos-types/star.svg",
    "/prize-placeholders/mug.svg",
    "/prize-photos/sonos-roam-2/01.jpg",
    // The GIF art Slack and signed-out visitors load (the Kudos Coach build's fix).
    "/kudos-gifs/confetti.gif",
    // The Kudos Coach bot's MCP server checks its own bearer token.
    "/api/mcp",
  ])("%s", async (path) => {
    expect(passes(await visit(path))).toBe(true);
  });

  it("only whole path segments: lookalikes still need a sign-in", () => {
    for (const path of ["/loginx", "/authority", "/not-allowedx", "/qr", "/quiz", "/q-codes", "/api/qrx", "/api", "/api/other", "/admin/q/x", "/kudos-typesx/a.svg", "/prize-placeholdersx", "/prize-photosx/a.jpg", "/icon.svg/x", "/kudos-gifsx/a.gif", "/api/mcpx"]) {
      expect(isPublicPath(path), path).toBe(false);
    }
    for (const path of ["/login", "/auth", "/auth/x", "/q/x", "/api/slack", "/api/cron/x", "/kudos-gifs/confetti.gif", "/api/mcp"]) expect(isPublicPath(path), path).toBe(true);
  });

  it("the matcher still skips Next's static files and the machine-to-machine endpoints", () => {
    const skipped = new RegExp(`^${config.matcher[0]!}$`);
    for (const path of ["/api/slack/events", "/api/cron/weekly-recap", "/api/cards/abc", "/api/mcp", "/_next/static/x.js", "/favicon.ico", "/prize-photos/sonos-roam-2/01.jpg"]) expect(skipped.test(path), path).toBe(false);
    for (const path of ["/", "/rewards", "/admin/people", "/q/abc", "/api/qr/abc/people", "/login"]) expect(skipped.test(path), path).toBe(true);
  });
});

describe("no sign-in to ask for: nobody is redirected", () => {
  it("staging open access (KUDOS_OPEN_ACCESS=1, KUDOS_ENVIRONMENT=staging, KUDOS_OPEN_ACCESS_EMAIL)", async () => {
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", "owner-1@example.com");
    expect(passes(await visit("/admin/people"))).toBe(true);
  });

  it("but not without KUDOS_OPEN_ACCESS_EMAIL (there's no default): sign-in as usual", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_OPEN_ACCESS_EMAIL", " ");
    expect((await visit("/admin/people")).headers.get("location")).toBe(loginFor("/admin/people"));
    vi.restoreAllMocks();
  });

  it("but open access is refused in production: sign-in as usual", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("KUDOS_OPEN_ACCESS", "1");
    vi.stubEnv("KUDOS_ENVIRONMENT", "production");
    expect((await visit("/admin/people")).headers.get("location")).toBe(loginFor("/admin/people"));
    vi.stubEnv("KUDOS_ENVIRONMENT", "staging");
    vi.stubEnv("KUDOS_PRODUCTION_HOSTS", "kudos.example.com");
    expect((await visit("/")).headers.get("location")).toBe(loginFor("/"));
    vi.restoreAllMocks();
  });

  it("demo mode (next dev, not on Vercel)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("KUDOS_DEMO_MODE", "1");
    expect(passes(await visit("/admin"))).toBe(true);
  });

  it("no Supabase settings at all (the proxy does nothing, as before)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(passes(await visit("/admin"))).toBe(true);
  });
});

describe("the sign-in tab", () => {
  it("reads \"Kudos – Sign in\" through the root template", async () => {
    const { metadata } = await import("@/app/login/page");
    expect(ROOT_TITLE.template.replace("%s", String(metadata.title))).toBe("Kudos – Sign in");
  });
});
