/**
 * Admin > Rewards (Overview, /admin/prizes) → "Sync all gift cards": super admins and owners only,
 * checked on the server (assertSuperAdmin()); the button isn't rendered for regular admins. Fake
 * Tremendous as fetch, MemoryStore with fake people; no network.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { clearCatalogCache } from "@/lib/fulfillment/tremendous/catalog";
import { catalogPrizeId } from "@/lib/fulfillment/tremendous/sync-plan";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeTremendous, TREMENDOUS_ON } from "./fake-tremendous";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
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

const { default: AdminPrizesPage } = await import("@/app/admin/prizes/page");
const { savePrizeAction, syncGiftCardsAction } = await import("@/app/admin/points-actions");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const DANIEL_EMAIL = "daniel.levi@example.com";
const MAYA_EMAIL = "maya.cohen@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const ENV_NAMES = ["KUDOS_TREMENDOUS_ENABLED", "KUDOS_TREMENDOUS_API_KEY", "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID", "KUDOS_TREMENDOUS_BASE_URL"];
let fake: FakeTremendous;

function useEnv(env: Record<string, string>) {
  for (const name of ENV_NAMES) vi.stubEnv(name, env[name] ?? "");
}
const run = async () => (await syncGiftCardsAction(null, new FormData()))!;
const catalogCards = () => ctx.store.prizes.filter((p) => ["FAKECOFFEE1", "FAKEBOOKS01", "FAKEVISA001"].some((id) => p.id === catalogPrizeId(id)));

beforeEach(() => {
  clearCatalogCache();
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  // These cards are in food_and_drink, blocked by default; this suite covers the other rules
  // (blocked groups: test/blocked-groups.test.ts).
  ctx.store.settings.blockedGiftCardGroups = [];
  ctx.user = OWNER;
  fake = new FakeTremendous();
  vi.stubGlobal("fetch", fake.fetch);
  useEnv(TREMENDOUS_ON);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Sync all gift cards", () => {
  it("an owner runs it: the counts are shown, the cards are in the shop; a second run is all unchanged", async () => {
    const result = await run();
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/^Gift cards synced: \d+ added, \d+ updated, \d+ hidden, \d+ unchanged\./);
    expect(catalogCards()).toHaveLength(3);
    expect(catalogCards().every((p) => p.isPublished && p.type === "gift_card")).toBe(true);
    clearCatalogCache();
    expect((await run()).message).toMatch(/^Gift cards synced: 0 added, 0 updated, 0 hidden, \d+ unchanged\./);
  });

  it("a super admin runs it too", async () => {
    await giveRole(MAYA_EMAIL, "super_admin");
    ctx.user = as(MAYA_EMAIL);
    expect((await run()).ok).toBe(true);
    expect(catalogCards()).toHaveLength(3);
  });

  it("a regular admin, a member and a signed-out visitor are refused on the server: no Tremendous call, nothing written", async () => {
    await giveRole(DANIEL_EMAIL, "admin");
    const before = structuredClone(ctx.store.prizes);
    for (const user of [as(DANIEL_EMAIL), as(MAYA_EMAIL), null]) {
      ctx.user = user;
      await expect(run(), user?.email ?? "signed out").rejects.toThrow();
    }
    expect(fake.calls).toHaveLength(0);
    expect(ctx.store.prizes).toEqual(before);
  });

  it("Tremendous off or failing: says why, writes nothing", async () => {
    const before = structuredClone(ctx.store.prizes);
    useEnv({});
    expect(await run()).toEqual({ ok: false, message: expect.stringMatching(/Tremendous is turned off/) });
    useEnv(TREMENDOUS_ON);
    fake.failNext(/GET \/products/, 401);
    expect(await run()).toEqual({ ok: false, message: expect.stringMatching(/^Nothing was changed\. Tremendous didn't accept the API key \(401\)/) });
    expect(ctx.store.prizes).toEqual(before);
  });

  it("the button is on Admin > Rewards for owners and super admins, never for regular admins", async () => {
    const page = async () => renderToStaticMarkup(await AdminPrizesPage());
    expect(await page()).toContain("Sync all gift cards");
    expect(await page()).toContain("Gift card catalog");
    await giveRole(MAYA_EMAIL, "super_admin");
    ctx.user = as(MAYA_EMAIL);
    expect(await page()).toContain("Sync all gift cards");
    await giveRole(DANIEL_EMAIL, "admin");
    ctx.user = as(DANIEL_EMAIL);
    const html = await page();
    expect(html).not.toContain("Sync all gift cards");
    expect(html).not.toContain("Gift card catalog");
    expect(html).not.toMatch(/only super admins/i);
  });

  it("a card hidden by the sync shows as hidden in the admin list", async () => {
    await run();
    fake.products = fake.products.filter((p) => p.id !== "FAKEBOOKS01");
    clearCatalogCache();
    expect((await run()).message).toMatch(/1 hidden/);
    const html = renderToStaticMarkup(await AdminPrizesPage());
    expect(html).toContain("Hidden: Tremendous can");
  });

  it("saving a published card that's hidden (or archived) says so, not \"live in the shop\"", async () => {
    const lunch = ctx.store.prizes.find((p) => p.name === "Team lunch on us")!;
    const save = async () => {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ id: lunch.id, type: "custom", category: lunch.category, name: lunch.name, description: lunch.description, pointCost: String(lunch.pointCost), isPublished: "on" })) fd.append(k, v);
      return (await savePrizeAction(null, fd))!;
    };
    expect(await save()).toEqual({ ok: true, message: "Saved. It's live in the shop." });
    lunch.stockHidden = true;
    expect(await save()).toEqual({ ok: true, message: "Saved (hidden from the shop for now)." });
    lunch.stockHidden = false;
    lunch.isArchived = true;
    expect(await save()).toEqual({ ok: true, message: "Saved (archived, so not in the shop)." });
  });
});
