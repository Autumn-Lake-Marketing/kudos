import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

const ctx = vi.hoisted(() => ({ deps: null as null | { store: MemoryStore; slack: FakeSlackClient; defer: (task: () => Promise<void>) => void } }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => ctx.deps }));

const { checkLowBalance } = await import("@/lib/redemptions/balance");
const { decideRedemption, handleNewRequest } = await import("@/lib/redemptions/approvals");

const SECRET = "test-cron-secret-not-real";
const MAYA_EMAIL = "maya.cohen@example.com";
const DANIEL_EMAIL = "daniel.levi@example.com";
const NOA_EMAIL = "noa.shapiro@example.com";

let store: MemoryStore;
let slack: FakeSlackClient;
let fake: FakeTremendous;
const logged: string[] = [];
const person = (email: string) => store.people.find((p) => p.email === email)!;
const setBalance = (dollars: number) => {
  fake.fundingSources[0]!.meta.available_amount = dollars;
  fake.fundingSources[0]!.meta.available_cents = Math.round(dollars * 100);
};
const alerts = () => slack.posted.filter((p) => p.text.includes("Tremendous balance for gift cards is down to"));
const check = () => checkLowBalance({ store, slack });

beforeEach(async () => {
  store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  // The owner is in Slack too; Daniel is an admin, Noa a super admin; Maya is a member.
  store.people.push({ ...person(MAYA_EMAIL), id: "owner-1", email: ADMIN_EMAILS[0]!, slackUserId: "U0OWNER", displayName: "Owner", realName: "Owner" });
  await store.setRole(person(DANIEL_EMAIL).id, "admin");
  await store.setRole(person(NOA_EMAIL).id, "super_admin");
  slack = new FakeSlackClient();
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  for (const [name, value] of Object.entries(TREMENDOUS_ON)) vi.stubEnv(name, value);
  ctx.deps = { store, slack, defer: (task) => void task() };
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  }
});

afterEach(() => {
  expect(logged.join("\n")).not.toContain("test-key-not-real");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("low balance alert", () => {
  it("is off without a threshold, and while Tremendous is off (no call at all)", async () => {
    expect((await check()).check).toBe("off");
    expect(fake.calls).toHaveLength(0);
    store.settings.lowBalanceThreshold = 1_000_000;
    vi.stubEnv("KUDOS_TREMENDOUS_ENABLED", "");
    expect((await check()).check).toBe("tremendous-off");
    expect(fake.calls).toHaveLength(0);
    expect(alerts()).toHaveLength(0);
  });

  it("DMs every redemption admin once when it drops below; not again while below; re-arms when it's back up", async () => {
    store.settings.lowBalanceThreshold = 100;
    setBalance(150);
    expect((await check()).check).toBe("ok");
    setBalance(99.5);
    const first = await check();
    expect(first).toMatchObject({ check: "alert", sent: 3, errors: [] });
    expect(alerts().map((a) => a.channel).sort()).toEqual([person(DANIEL_EMAIL).slackUserId, person(NOA_EMAIL).slackUserId, "U0OWNER"].sort());
    expect(alerts()[0]!.text).toBe(":warning: The Tremendous balance for gift cards is down to $99.50, below the $100.00 alert you set. Add funds in Tremendous so gift cards keep going out.");
    expect(slack.postsTo(person(MAYA_EMAIL).slackUserId!)).toHaveLength(0);

    setBalance(20);
    expect((await check()).check).toBe("below");
    expect(alerts()).toHaveLength(3);

    setBalance(100);
    expect((await check()).check).toBe("rearmed");
    setBalance(90);
    expect((await check()).check).toBe("alert");
    expect(alerts()).toHaveLength(6);
  });

  it("when nobody could be told (every DM failed, or Slack isn't set up) it stays armed for the next check (review r1)", async () => {
    store.settings.lowBalanceThreshold = 100;
    setBalance(50);
    for (const p of store.people) slack.failPostsTo.add(p.slackUserId!);
    expect(await check()).toMatchObject({ check: "alert", sent: 0 });
    expect(store.settings.lowBalanceAlertedAt).toBeNull();
    slack.failPostsTo.clear();
    expect(await check()).toMatchObject({ check: "alert", sent: 3 });
    expect(store.settings.lowBalanceAlertedAt).not.toBeNull();
    store.settings.lowBalanceAlertedAt = null;
    expect(await checkLowBalance({ store, slack: null })).toMatchObject({ check: "unread" });
    expect(store.settings.lowBalanceAlertedAt).toBeNull();
  });

  it("a failure finding the admins claims nothing; a failed send gives back only its own claim (review r2)", async () => {
    store.settings.lowBalanceThreshold = 100;
    setBalance(50);
    const real = store.listPeople.bind(store);
    store.listPeople = async () => {
      throw new Error("directory unavailable");
    };
    await expect(check()).rejects.toThrow(/directory unavailable/);
    expect(store.settings.lowBalanceAlertedAt).toBeNull();
    store.listPeople = real;
    // A newer alert than the claim being given back stays.
    const newer = new Date(Date.now() + 60_000);
    store.settings.lowBalanceAlertedAt = newer;
    await store.releaseLowBalanceAlert(new Date(Date.now() - 60_000));
    expect(store.settings.lowBalanceAlertedAt).toEqual(newer);
    await store.releaseLowBalanceAlert(newer);
    expect(store.settings.lowBalanceAlertedAt).toBeNull();
  });

  it("a balance that can't be read changes nothing", async () => {
    store.settings.lowBalanceThreshold = 100;
    fake.failNext(/^GET \/funding_sources$/, 500);
    expect((await check()).check).toBe("unread");
    expect(store.settings.lowBalanceAlertedAt).toBeNull();
    expect(alerts()).toHaveLength(0);
  });

  it("is checked after a gift card is ordered from Slack", async () => {
    store.settings.lowBalanceThreshold = 100;
    setBalance(60);
    const coffee = store.prizes.find((p) => p.type === "gift_card")!;
    for (const d of coffee.denominations) d.tremendousProductId = "FAKECOFFEE1";
    await store.adjustPoints({ personId: person(MAYA_EMAIL).id, amount: 1000, reason: "test", actor: ADMIN_EMAILS[0]! });
    const r = await store.requestRedemption({ personId: person(MAYA_EMAIL).id, prizeId: coffee.id, denominationId: coffee.denominations[0]!.id, variantId: null, shipping: null });
    await handleNewRequest({ store, slack }, r, coffee);
    expect(alerts()).toHaveLength(0);
    await decideRedemption({ store, slack }, { redemptionId: r.id, action: "approve", admin: person(DANIEL_EMAIL) });
    expect(fake.purchases).toBe(1);
    expect(alerts()).toHaveLength(3);
  });

  it("is checked by the daily cron, which still reports the celebrations", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    store.settings.lowBalanceThreshold = 100;
    setBalance(10);
    const { GET } = await import("@/app/api/cron/celebrations/route");
    const res = await GET(new Request("https://kudos.example.com/api/cron/celebrations", { headers: { authorization: `Bearer ${SECRET}` } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ lowBalance: "alert" });
    expect(alerts()).toHaveLength(3);
    const again = await GET(new Request("https://kudos.example.com/api/cron/celebrations", { headers: { authorization: `Bearer ${SECRET}` } }));
    expect(await again.json()).toMatchObject({ lowBalance: "below" });
    expect(alerts()).toHaveLength(3);
  });
});
