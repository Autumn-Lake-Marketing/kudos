import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { applyCelebrationImport, planCelebrationImport } from "@/lib/celebrations/import";
import { MemoryStore } from "@/lib/data/memory-store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { parseDollars, parsePrizeForm } from "@/lib/points/prize-form";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSupabase } from "./fake-supabase";

const reader = (fields: Record<string, string>) => (name: string) => fields[name] ?? "";

describe("F11: gift-card amounts stop at the database's $1,000,000 cap", () => {
  it("parseDollars accepts up to $1,000,000 and refuses more", () => {
    expect(parseDollars("1000000")).toBe(100_000_000);
    expect(parseDollars("$1,000,000.00")).toBe(100_000_000);
    expect(parseDollars("1,000")).toBe(100_000);
    expect(parseDollars("1000000.01")).toBeNull();
    expect(parseDollars("1000001")).toBeNull();
    expect(parseDollars("9999999.99")).toBeNull();
  });

  it("the form says so clearly", () => {
    const result = parsePrizeForm("gift_card", reader({ name: "Big card", brand: "Example", "denom.0.amount": "1000001", "denom.0.points": "100" }));
    expect(result).toEqual({ ok: false, message: "Amount 1: gift card amounts go up to $1,000,000." });
    expect(parsePrizeForm("gift_card", reader({ name: "Big card", brand: "Example", "denom.0.amount": "abc", "denom.0.points": "100" }))).toEqual({
      ok: false,
      message: "Amount 1: enter a dollar value like 25 or 12.50.",
    });
  });
});

describe("F11: SupabaseStore.savePrize is one database call", () => {
  it("sends the whole change to save_prize() and nothing else writes", async () => {
    const db = new FakeSupabase();
    db.rpcs.set("save_prize", (args) => {
      db.table("prizes").push({ id: args.p_prize_id, type: "custom", category: "experiences", name: "Lunch", description: "", brand: null, point_cost: 100, stock: null, is_published: true, is_archived: false, is_example: false, sort_order: 0, created_at: "2026-11-16T00:00:00Z" });
      return args.p_prize_id;
    });
    const store = new SupabaseStore(db as unknown as SupabaseClient);
    const saved = await store.savePrize(
      null,
      { type: "custom", category: "experiences", name: "Lunch", description: "", brand: null, pointCost: 100, stock: null, isPublished: true, sortOrder: 0, denominations: [], variants: [] },
      { newId: "11111111-2222-4333-8444-555555555555", images: [{ storagePath: null, url: "https://example.com/a.png", alt: "A" }] },
    );
    expect(saved.id).toBe("11111111-2222-4333-8444-555555555555");
    const writes = db.calls.filter((c) => c.action !== "select");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ table: "save_prize", action: "rpc", payload: { p_is_new: true, p_plan: { images: [{ url: "https://example.com/a.png" }] } } });
  });
});

describe("F11: the celebration import saves every good row at once, or none", () => {
  const csv = (rows: string[]) => ["email,birthday,start_date", ...rows].join("\n");

  it("a failure saves nothing (no half import)", async () => {
    const store = MemoryStore.fromFakeData(buildFakeData());
    const before = JSON.stringify(store.celebrations);
    const [a, b] = store.people.filter((p) => p.email);
    const plan = planCelebrationImport(csv([`${a!.email},03-14,`, `${b!.email},04-01,2020-01-05`]), store.people);
    expect(plan.updates.length).toBeGreaterThan(1);
    // The second row's person disappears before the save: the database refuses the whole batch.
    store.people = store.people.filter((p) => p.id !== b!.id);
    await expect(applyCelebrationImport(store, plan)).rejects.toThrow(/celebrations/);
    expect(JSON.stringify(store.celebrations)).toBe(before);
  });

  it("SupabaseStore saves the import in one upsert", async () => {
    const db = new FakeSupabase();
    const store = new SupabaseStore(db as unknown as SupabaseClient);
    await store.setCelebrations([
      { personId: "p1", kind: "birthday", month: 3, day: 14, year: null },
      { personId: "p2", kind: "work_anniversary", month: 4, day: 1, year: 2020 },
    ]);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]).toMatchObject({ table: "celebrations", action: "upsert", options: { onConflict: "person_id,kind" } });
  });
});
