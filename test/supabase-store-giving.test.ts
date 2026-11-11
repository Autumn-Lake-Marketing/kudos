import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { SupabaseStore } from "@/lib/data/supabase-store";

type Result = { data: unknown; error: { message: string; code?: string } | null };

/**
 * Just enough of the Supabase client for the reads below: every query builder method returns the
 * builder, and awaiting it (or .single() / .maybeSingle()) gives the canned result for its table
 * or function.
 */
function fakeDb(results: Record<string, Result>): SupabaseClient {
  const builder = (key: string) => {
    const result = results[key] ?? { data: null, error: { message: `no fake for ${key}` } };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "range", "gte", "lt", "is", "or", "update", "upsert", "insert"]) b[m] = () => b;
    b.single = async () => result;
    b.maybeSingle = async () => result;
    b.then = (ok: (r: Result) => unknown, fail?: (e: unknown) => unknown) => Promise.resolve(result).then(ok, fail);
    return b;
  };
  return { from: (table: string) => builder(table), rpc: (fn: string) => builder(`rpc:${fn}`) } as unknown as SupabaseClient;
}

const PHASE2_SETTINGS = {
  kudos_channel_id: "C0KUDOS",
  celebrations_channel_id: null,
  weekly_recap_enabled: true,
  celebrations_enabled: true,
  last_recap_week_start: null,
  last_celebrations_date: null,
  points_enabled: true,
  monthly_allowance: 100,
  point_options: [0, 10, 25, 50],
  leaderboard_enabled: true,
  dollars_per_point: "0.1000",
  fulfillment_channel_id: null,
};

describe("SupabaseStore before the giving_controls migration has run", () => {
  const store = new SupabaseStore(
    fakeDb({
      settings: { data: PHASE2_SETTINGS, error: null },
      "rpc:points_config": { data: { points_enabled: true, monthly_allowance: 100, point_options: [0, 10, 25, 50], leaderboard_enabled: true }, error: null },
      people_giving_settings: { data: null, error: { message: "relation \"public.people_giving_settings\" does not exist", code: "42P01" } },
    }),
  );

  it("reads today's behavior from the Phase 2 settings row: giving on, monthly, manual approval", async () => {
    expect(await store.getSettings()).toMatchObject({ givingEnabledDefault: true, monthlyAllowance: 100, allowancePeriod: "monthly", allowanceResetAt: null, giftCardApproval: "manual" });
    expect(await store.getPointsConfig()).toMatchObject({ givingEnabledDefault: true, allowancePeriod: "monthly", allowanceResetAt: null });
  });

  it("treats the missing per-person table as nobody having their own setting", async () => {
    expect(await store.getPersonGiving("p1")).toBeNull();
    expect(await store.listPersonGiving()).toEqual([]);
  });
});

describe("SupabaseStore after the migration", () => {
  it("maps the giving columns and a person's row", async () => {
    const store = new SupabaseStore(
      fakeDb({
        settings: { data: { ...PHASE2_SETTINGS, giving_enabled_default: false, allowance_period: "weekly", allowance_reset_at: "2026-11-10T08:00:00Z", gift_card_approval: "auto" }, error: null },
        people_giving_settings: { data: { person_id: "p1", can_give: null, allowance: 30, reset_period: "quarterly", manual_reset_at: "2026-11-09T08:00:00Z" }, error: null },
      }),
    );
    expect(await store.getSettings()).toMatchObject({
      givingEnabledDefault: false,
      allowancePeriod: "weekly",
      allowanceResetAt: new Date("2026-11-10T08:00:00Z"),
      giftCardApproval: "auto",
    });
    expect(await store.getPersonGiving("p1")).toEqual({ personId: "p1", canGive: null, allowance: 30, resetPeriod: "quarterly", manualResetAt: new Date("2026-11-09T08:00:00Z") });
  });

  it("still surfaces other read errors", async () => {
    const store = new SupabaseStore(fakeDb({ people_giving_settings: { data: null, error: { message: "permission denied", code: "42501" } } }));
    await expect(store.getPersonGiving("p1")).rejects.toThrow(/get giving settings: permission denied/);
  });
});
