import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";

// The path the proxy passes to the admin layout (a rewards manager is let through only on the
// request pages), and the hourly reminder route's guard.

const ctx = vi.hoisted(() => ({ user: null as { id: string } | null, store: null as unknown as MemoryStore }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: async () => (ctx.user ? { data: { user: ctx.user }, error: null } : { data: { user: null }, error: new Error("Auth session missing!") }) } }),
}));
vi.mock("@/lib/data", () => ({ getPointsWriter: async () => ctx.store, getOwnerReader: () => ctx.store, getNotificationSlack: () => null }));

const { proxy } = await import("@/proxy");
const route = await import("@/app/api/cron/request-reminders/route");

const forwarded = (res: Response) => res.headers.get("x-middleware-request-x-kudos-path");

beforeEach(() => {
  ctx.user = { id: "u1" };
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.example.com");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("KUDOS_DEMO_MODE", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS", "");
  vi.stubEnv("CRON_SECRET", "test-cron-secret");
  vi.stubEnv("KUDOS_EMAIL_MODE", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the proxy passes the rendered path on", () => {
  it("as x-kudos-path, overwriting whatever the visitor sent", async () => {
    const plain = await proxy(new NextRequest("https://kudos.example.com/admin/redemptions/r1?status=all"));
    expect(forwarded(plain)).toBe("/admin/redemptions/r1");
    const spoofed = await proxy(new NextRequest("https://kudos.example.com/admin/people", { headers: { "x-kudos-path": "/admin/redemptions" } }));
    expect(forwarded(spoofed)).toBe("/admin/people");
  });

  it("also without Supabase settings (demo, local)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const res = await proxy(new NextRequest("https://kudos.example.com/admin/overview"));
    expect(forwarded(res)).toBe("/admin/overview");
  });
});

describe("GET /api/cron/request-reminders", () => {
  it("refuses anyone without the cron secret", async () => {
    expect((await route.GET(new Request("https://kudos.example.com/api/cron/request-reminders"))).status).toBe(401);
    expect((await route.GET(new Request("https://kudos.example.com/api/cron/request-reminders", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
  });

  it("with the secret: runs (no Slack and email off here, so nothing goes out)", async () => {
    const res = await route.GET(new Request("https://kudos.example.com/api/cron/request-reminders", { headers: { authorization: "Bearer test-cron-secret" } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "off", sent: 0 });
  });
});
