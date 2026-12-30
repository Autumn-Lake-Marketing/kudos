import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { clearCatalogCache } from "@/lib/fulfillment/tremendous/catalog";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

// GET /api/cron/tremendous-catalog: the daily gift card sync, behind the same CRON_SECRET check
// as the other cron routes. Fake Tremendous (as fetch) and a MemoryStore; no network.

const ctx = vi.hoisted(() => ({ store: null as unknown as MemoryStore }));
vi.mock("@/lib/data", () => ({ getPointsWriter: async () => ctx.store, getOwnerReader: () => ctx.store }));

const { GET } = await import("@/app/api/cron/tremendous-catalog/route");

const SECRET = "test-cron-secret-not-real";
const req = (authorization?: string) => new Request("https://kudos.example.com/api/cron/tremendous-catalog", { headers: authorization ? { authorization } : {} });
let fake: FakeTremendous;

function useEnv(env: Record<string, string>) {
  for (const name of ["KUDOS_TREMENDOUS_ENABLED", "KUDOS_TREMENDOUS_API_KEY", "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID", "KUDOS_TREMENDOUS_BASE_URL"]) vi.stubEnv(name, env[name] ?? "");
}

beforeEach(() => {
  clearCatalogCache();
  vi.stubEnv("CRON_SECRET", SECRET);
  useEnv(TREMENDOUS_ON);
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  ctx.store = new MemoryStore();
  // These cards are in food_and_drink, blocked by default; this suite covers the rest of the sync
  // (blocked groups: test/blocked-groups.test.ts).
  ctx.store.settings.blockedGiftCardGroups = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("tremendous catalog cron route", () => {
  it("401 without the secret or with a wrong one: no Tremendous call, nothing written", async () => {
    for (const auth of [undefined, "Bearer wrong", SECRET, `Bearer ${SECRET}x`, "Basic abc"]) {
      expect((await GET(req(auth))).status, String(auth)).toBe(401);
    }
    expect(fake.calls).toHaveLength(0);
    expect(ctx.store.prizes).toHaveLength(0);
  });

  it("refuses everything when CRON_SECRET isn't set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(req("Bearer "))).status).toBe(401);
    expect((await GET(req("Bearer undefined"))).status).toBe(401);
    expect(fake.calls).toHaveLength(0);
  });

  it("runs the sync with the right secret and reports the counts; a second run changes nothing", async () => {
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; counts: Record<string, number>; detail: string };
    expect(body).toMatchObject({ status: "synced", counts: { added: 3, updated: 0, hidden: 0, unchanged: 0 } });
    expect(body.detail).toBe("Gift cards synced: 3 added, 0 updated, 0 hidden, 0 unchanged.");
    expect(ctx.store.prizes.map((p) => p.name).sort()).toEqual(["Example Books Card", "Example Coffee eGift", "Example Prepaid Card"]);
    clearCatalogCache();
    const again = (await (await GET(req(`Bearer ${SECRET}`))).json()) as { counts: Record<string, number> };
    expect(again.counts).toMatchObject({ added: 0, updated: 0, hidden: 0, unchanged: 3 });
  });

  it("Tremendous off: 200 \"off\", no HTTP call, nothing written", async () => {
    useEnv({});
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "off" });
    expect(fake.calls).toHaveLength(0);
    expect(ctx.store.prizes).toHaveLength(0);
  });

  it("a Tremendous error: 502 with the reason, nothing written", async () => {
    fake.failNext(/GET \/products/, 429);
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ status: "error", detail: expect.stringMatching(/^Nothing was changed\. Tremendous is limiting/) });
    expect(ctx.store.prizes).toHaveLength(0);
  });
});
