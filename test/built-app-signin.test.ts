import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUILT_APP_ON, startBuiltApp, titlesIn, type BuiltApp } from "./built-app";

/**
 * Sign in with Slack on the built app (next build + next start): a signed-out visitor of any page
 * that isn't public is sent to /login?next=<where they were going> by the real proxy, and the
 * public pages answer without a session. Supabase settings point at an address nothing listens
 * on: with no session cookie, Supabase's client never calls it. Skipped unless TEST_BUILT_APP=1
 * (`npm run build && npm run test:built`; CI runs it after its build).
 */
const SUPABASE = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
  NEXT_PUBLIC_SITE_URL: "https://kudos.example.com",
};

describe.skipIf(!BUILT_APP_ON)("Sign in with Slack on the built app", () => {
  let app: BuiltApp | null = null;
  const get = (path: string) => fetch(`${app!.base}${path}`, { redirect: "manual" });
  const loginLocation = (res: Response) => {
    const location = res.headers.get("location");
    return location ? new URL(location, app!.base) : null;
  };

  beforeAll(async () => {
    app = await startBuiltApp(SUPABASE);
  }, 90_000);

  afterAll(async () => app?.stop());

  for (const path of ["/", "/rewards?tab=gift", "/admin", "/admin/people", "/does-not-exist"]) {
    it(`signed out, ${path} goes to sign-in and back`, async () => {
      const res = await get(path);
      expect(res.status).toBe(307);
      const to = loginLocation(res)!;
      expect(to.pathname).toBe("/login");
      expect(to.searchParams.get("next")).toBe(path);
    });
  }

  it("the sign-in page: \"Sign in with Slack\", tab \"Kudos – Sign in\", no Google", async () => {
    const res = await get("/login?next=%2Fadmin");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(titlesIn(html)).toEqual(["Kudos – Sign in"]);
    expect(html).toContain("Sign in with Slack");
    expect(html).not.toMatch(/google/i);
  });

  it("\"You're not on the Kudos team\" and the admins-only page answer without a session", async () => {
    const team = await get("/not-allowed");
    expect(team.status).toBe(200);
    expect(await team.text()).toContain("You&#x27;re not on the Kudos team");
    expect(await (await get("/not-allowed?reason=admin")).text()).toContain("Admins only");
  });

  it("admin downloads answer a signed-out caller with 403 themselves (no sign-in page)", async () => {
    for (const path of ["/admin/export", "/admin/export/ledger"]) {
      const res = await get(path);
      expect(res.status, path).toBe(403);
      expect(res.headers.get("location"), path).toBeNull();
    }
  });

  it("the machine-to-machine and visitor routes are never sent to sign-in", async () => {
    for (const path of ["/api/cron/weekly-recap", "/api/cards/abc", "/q/AbCdEf0123456789", "/auth/refused"]) {
      const to = loginLocation(await get(path));
      expect(to?.pathname ?? null, path).not.toBe("/login");
    }
    expect((await get("/api/cron/weekly-recap")).status).toBe(401);
  });
});
