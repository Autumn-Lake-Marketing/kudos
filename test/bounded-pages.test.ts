import type { SupabaseClient } from "@supabase/supabase-js";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ledgerToCsv } from "@/lib/analytics/points-export";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { KudosQuery, LedgerQuery, RedemptionQuery } from "@/lib/data/store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import type { LedgerEntry } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSupabase } from "./fake-supabase";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getAdminDeps: async () => ({ store: ctx.store, slack: null }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: HomePage } = await import("@/app/page");
const { default: PointsAdminPage } = await import("@/app/admin/points/page");
const { GET: exportLedger } = await import("@/app/admin/export/ledger/route");

const MAYA = "maya.cohen@example.com";
const ADMIN: SessionUser = { id: "u-admin", email: ADMIN_EMAILS[0]!, emailVerified: true };

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
});

describe("F5 / F17: the home page reads only what it shows", () => {
  it("asks for the received and given lists with a limit, and for counts, never the whole history", async () => {
    ctx.user = { id: "u-maya", email: MAYA, emailVerified: true };
    const listKudos = vi.spyOn(ctx.store, "listKudos");
    const counts = vi.spyOn(ctx.store, "kudosCounts");
    const html = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    const queries = listKudos.mock.calls.map(([q]) => q as KudosQuery);
    expect(queries.every((q) => q.limit !== undefined && q.limit <= 121)).toBe(true);
    expect(queries.some((q) => q.personId)).toBe(false);
    const maya = ctx.store.people.find((p) => p.email === MAYA)!;
    expect(queries).toContainEqual({ receivedBy: maya.id, limit: 4 });
    expect(queries).toContainEqual({ givenBy: maya.id, limit: 4 });
    expect(counts).toHaveBeenCalledWith(maya.id);
    // The stats still show all-time totals.
    const { received, given, givers } = await ctx.store.kudosCounts(maya.id);
    expect(received).toBeGreaterThan(3);
    expect(html).toContain(`Kudos received</p><p class="stat-value">${received}</p>`);
    expect(html).toContain(`Kudos given</p><p class="stat-value">${given}</p>`);
    expect(html).toContain(`People who thanked you</p><p class="stat-value">${givers}</p>`);
  });
});

describe("F17: Admin > Points reads bounded windows", () => {
  it("never loads the whole ledger or every redemption", async () => {
    ctx.user = ADMIN;
    const listLedger = vi.spyOn(ctx.store, "listLedger");
    const listRedemptions = vi.spyOn(ctx.store, "listRedemptions");
    const balances = vi.spyOn(ctx.store, "pointsBalances");
    const html = renderToStaticMarkup(await PointsAdminPage({ searchParams: Promise.resolve({}) }));
    expect(balances).toHaveBeenCalledTimes(1);
    for (const [q] of listLedger.mock.calls as [LedgerQuery | undefined][]) {
      expect(q, JSON.stringify(q)).toBeDefined();
      // Either the latest N, or a time window.
      expect(q!.limit !== undefined || q!.from !== undefined, JSON.stringify(q)).toBe(true);
    }
    for (const [q] of listRedemptions.mock.calls as [RedemptionQuery | undefined][]) expect(q?.ids?.length).toBeGreaterThan(0);
    expect(html).toContain("Recent ledger entries");
  });

  it("a manual-period giver who was never reset only adds their own gives, not everyone's", async () => {
    ctx.user = ADMIN;
    const maya = ctx.store.people.find((p) => p.email === MAYA)!;
    await ctx.store.savePersonGiving({ personId: maya.id, canGive: true, allowance: 100, resetPeriod: "manual" });
    const listLedger = vi.spyOn(ctx.store, "listLedger");
    await PointsAdminPage({ searchParams: Promise.resolve({}) });
    for (const [q] of listLedger.mock.calls as [LedgerQuery | undefined][]) {
      expect(q!.limit !== undefined || q!.from !== undefined || q!.giverId === maya.id, JSON.stringify(q)).toBe(true);
    }
    expect(listLedger.mock.calls.some(([q]) => (q as LedgerQuery).giverId === maya.id)).toBe(true);
  });

  it("counts a manual giver's gives once in 'used' (review round 2)", async () => {
    ctx.user = ADMIN;
    const maya = ctx.store.people.find((p) => p.email === MAYA)!;
    await ctx.store.savePersonGiving({ personId: maya.id, canGive: true, allowance: 1000, resetPeriod: "manual" });
    const used = ctx.store.ledger.filter((e) => e.kind === "give" && e.giverId === maya.id).reduce((n, e) => n + e.amount, 0);
    expect(used).toBeGreaterThan(0);
    const html = renderToStaticMarkup(await PointsAdminPage({ searchParams: Promise.resolve({ tab: "who" }) }));
    expect(html).toContain(`Giving on · ${used} / 1000 since the last reset`);
  });

  it("shows the same balances as adding up the whole ledger did", async () => {
    ctx.user = ADMIN;
    const html = renderToStaticMarkup(await PointsAdminPage({ searchParams: Promise.resolve({}) }));
    const maya = ctx.store.people.find((p) => p.email === MAYA)!;
    const all = (await ctx.store.pointsBalances()).find((b) => b.personId === maya.id)!;
    expect(html).toContain(`<td>${maya.realName ?? maya.displayName}</td><td class="num">${all.earned}</td><td class="num">${all.held}</td><td class="num">${all.spent}</td><td class="num"><strong>${all.available}</strong>`);
  });
});

describe("F17: the ledger CSV streams page by page", () => {
  it("reads 1,000 entries at a time and gives the same file as before", async () => {
    ctx.user = ADMIN;
    const person = ctx.store.people[0]!;
    const base = ctx.store.ledger.length;
    for (let i = 0; i < 2300; i += 1) {
      ctx.store.ledger.push({
        id: `bulk-${String(i).padStart(5, "0")}`,
        kind: "adjust",
        personId: person.id,
        amount: 1,
        giverId: null,
        kudosId: null,
        redemptionId: null,
        reason: "bulk test",
        createdBy: ADMIN.email,
        createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, i)),
      } as LedgerEntry);
    }
    const listLedger = vi.spyOn(ctx.store, "listLedger");
    const res = await exportLedger();
    expect(res.body).toBeInstanceOf(ReadableStream);
    const csv = await res.text();
    expect(listLedger.mock.calls.map(([q]) => q)).toEqual([
      { offset: 0, limit: 1000 },
      { offset: 1000, limit: 1000 },
      { offset: 2000, limit: 1000 },
    ]);
    expect(csv.split("\r\n").filter(Boolean)).toHaveLength(base + 2300 + 1);
    expect(csv).toBe(ledgerToCsv(ctx.store.ledger, ctx.store.people, "Asia/Hebron"));
  });
});

describe("F5 / F17: SupabaseStore queries", () => {
  function store() {
    const db = new FakeSupabase();
    return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
  }

  it("received kudos come from received_kudos() with a limit, never a list of ids in the URL", async () => {
    const { db, store: s } = store();
    const rows = Array.from({ length: 1500 }, (_, i) => ({
      id: `k-${String(i).padStart(5, "0")}`,
      giver_id: "g",
      value_id: null,
      message: "x",
      source: "modal",
      context_permalink: null,
      slack_channel_id: null,
      slack_message_ts: null,
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      kudos_recipients: [{ person_id: "maya" }],
    }));
    db.rpcs.set("received_kudos", () => rows);
    expect(await s.listKudos({ receivedBy: "maya", limit: 4 })).toHaveLength(4);
    const call = db.calls.at(-1)!;
    expect(call).toMatchObject({ table: "received_kudos", action: "rpc", payload: { p_person_id: "maya" }, range: [0, 3] });
    expect(call.select).toBe("*, kudos_recipients(person_id)");
    expect(call.filters.some((f) => f.op === "or" || f.op === "in")).toBe(false);
    // All of them, page by page, when asked for everything.
    expect(await s.listKudos({ receivedBy: "maya" })).toHaveLength(1500);
  });

  it("given kudos filter on the giver with a limit, and counts come from person_kudos_counts()", async () => {
    const { db, store: s } = store();
    db.rpcs.set("person_kudos_counts", () => [{ received: 1200, given: 5, givers: 3 }]);
    await s.listKudos({ givenBy: "maya", limit: 4 });
    expect(db.calls.at(-1)).toMatchObject({ table: "kudos", range: [0, 3], filters: [{ op: "eq", column: "giver_id", value: "maya" }] });
    expect(await s.kudosCounts("maya")).toEqual({ received: 1200, given: 5, givers: 3 });
  });

  it("the latest ledger entries are one bounded, newest-first page", async () => {
    const { db, store: s } = store();
    db.table("points_ledger").push(
      ...Array.from({ length: 1500 }, (_, i) => ({ id: `l-${String(i).padStart(5, "0")}`, kind: "adjust", person_id: "p", amount: 1, created_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() })),
    );
    const latest = await s.listLedger({ newestFirst: true, limit: 40 });
    expect(latest).toHaveLength(40);
    expect(latest[0]!.id).toBe("l-01499");
    expect(db.calls.filter((c) => c.table === "points_ledger").map((c) => c.range)).toEqual([[0, 39]]);
    expect((await s.listLedger({ offset: 1000, limit: 1000 })).map((e) => e.id)[0]).toBe("l-01000");
  });

  it("redemptions can be read by id", async () => {
    const { db, store: s } = store();
    await s.listRedemptions({ ids: ["r1", "r2"] });
    expect(db.calls.at(-1)!.filters).toContainEqual({ op: "in", column: "id", value: ["r1", "r2"] });
  });
});
