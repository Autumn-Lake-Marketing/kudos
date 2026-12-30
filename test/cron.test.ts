import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { isAuthorizedCronRequest } from "@/lib/cron/auth";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ deps: null as null | { store: MemoryStore; slack: FakeSlackClient; defer: () => void } }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => ctx.deps }));

const { GET: weeklyRecapGET } = await import("@/app/api/cron/weekly-recap/route");

const SECRET = "test-cron-secret-not-real";
const req = (path: string, authorization?: string) =>
  new Request(`https://kudos.example.com${path}`, { headers: authorization ? { authorization } : {} });

describe("cron secret guard", () => {
  it("accepts only the exact bearer secret", () => {
    expect(isAuthorizedCronRequest(req("/x", `Bearer ${SECRET}`), SECRET)).toBe(true);
    expect(isAuthorizedCronRequest(req("/x", `Bearer ${SECRET}x`), SECRET)).toBe(false);
    expect(isAuthorizedCronRequest(req("/x", SECRET), SECRET)).toBe(false);
    expect(isAuthorizedCronRequest(req("/x"), SECRET)).toBe(false);
  });

  it("refuses everything when CRON_SECRET isn't set", () => {
    expect(isAuthorizedCronRequest(req("/x", "Bearer "), "")).toBe(false);
    expect(isAuthorizedCronRequest(req("/x", "Bearer undefined"), undefined)).toBe(false);
  });
});

describe("cron routes", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const store = new MemoryStore();
    store.settings.kudosChannelId = "C0KUDOS";
    ctx.deps = { store, slack: new FakeSlackClient(), defer: () => {} };
  });
  afterEach(() => vi.unstubAllEnvs());

  it("weekly recap: 401 without the secret, and nothing is posted", async () => {
    expect((await weeklyRecapGET(req("/api/cron/weekly-recap"))).status).toBe(401);
    expect((await weeklyRecapGET(req("/api/cron/weekly-recap", "Bearer wrong"))).status).toBe(401);
    expect(ctx.deps!.slack.posted).toHaveLength(0);
  });

  it("weekly recap: runs with the secret", async () => {
    const res = await weeklyRecapGET(req("/api/cron/weekly-recap", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "posted" });
    expect(ctx.deps!.slack.posted).toHaveLength(1);
  });
});

describe("celebrations cron route", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const store = new MemoryStore();
    store.settings.kudosChannelId = "C0KUDOS";
    ctx.deps = { store, slack: new FakeSlackClient(), defer: () => {} };
  });
  afterEach(() => vi.unstubAllEnvs());

  it("401 without the secret", async () => {
    const { GET } = await import("@/app/api/cron/celebrations/route");
    expect((await GET(req("/api/cron/celebrations"))).status).toBe(401);
    expect((await GET(req("/api/cron/celebrations", "Bearer nope"))).status).toBe(401);
  });

  it("runs with the secret (nothing to celebrate → posts nothing)", async () => {
    const { GET } = await import("@/app/api/cron/celebrations/route");
    const res = await GET(req("/api/cron/celebrations", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "skipped" });
    expect(ctx.deps!.slack.posted).toHaveLength(0);
  });
});
