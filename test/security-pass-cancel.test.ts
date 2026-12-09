import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PointsRuleError } from "@/lib/data/store";
import { FakeSupabase } from "./fake-supabase";

/**
 * The security pass locked kudos_cancel_redemption() to the service role, so the web's "Cancel
 * request" must go through the service role's kudos_cancel_redemption_for() with the person the
 * server matched from the sign-in, and never through the member's own session.
 */

const ctx = vi.hoisted(() => ({ service: null as unknown, userClients: 0 }));

vi.mock("@/lib/supabase/server", () => ({
  createUserSupabase: async () => {
    ctx.userClients += 1;
    throw new Error("a cancel never runs on the member's own session");
  },
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ctx.service }));

const { cancelOwnRedemption } = await import("@/lib/data");

const ROW = {
  id: "11111111-0000-4000-8000-000000000001",
  person_id: "22222222-0000-4000-8000-000000000002",
  prize_id: "33333333-0000-4000-8000-000000000003",
  denomination_id: null,
  variant_id: null,
  prize_name: "Lunch on us",
  option_label: null,
  points: 150,
  stock_reserved: false,
  status: "cancelled",
  requested_at: "2026-12-01T10:00:00Z",
  cancelled_at: "2026-12-01T10:05:00Z",
  decided_by: "requester",
  decided_by_person_id: "22222222-0000-4000-8000-000000000002",
};

let service: FakeSupabase;

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("KUDOS_DEMO_MODE", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS", "");
  service = new FakeSupabase();
  ctx.service = service;
  ctx.userClients = 0;
});

describe("cancelOwnRedemption() after the security pass", () => {
  it("calls kudos_cancel_redemption_for() on the service role with the matched person, never the member's session", async () => {
    service.rpcs.set("kudos_cancel_redemption_for", () => ({ cancelled: true, redemption: ROW }));
    const result = await cancelOwnRedemption(ROW.id, ROW.person_id);
    expect(result.cancelled).toBe(true);
    expect(result.redemption).toMatchObject({ id: ROW.id, status: "cancelled", decidedBy: "requester", points: 150 });
    expect(service.calls).toEqual([
      expect.objectContaining({ table: "kudos_cancel_redemption_for", action: "rpc", payload: { p_redemption_id: ROW.id, p_person_id: ROW.person_id } }),
    ]);
    expect(ctx.userClients).toBe(0);
  });

  it("the database's refusal (someone else's request, or a missing one) comes back in its own words", async () => {
    service.rpcs.set("kudos_cancel_redemption_for", () => {
      throw { message: "Only the person who asked for it can cancel this request", code: "P0001" };
    });
    const refused = cancelOwnRedemption(ROW.id, "44444444-0000-4000-8000-000000000004");
    await expect(refused).rejects.toBeInstanceOf(PointsRuleError);
    await expect(refused).rejects.toThrow("Only the person who asked for it can cancel this request");
    expect(ctx.userClients).toBe(0);
  });

  it("a request that has moved on is left alone (cancelled: false with the row as it is)", async () => {
    service.rpcs.set("kudos_cancel_redemption_for", () => ({ cancelled: false, redemption: { ...ROW, status: "approved", cancelled_at: null } }));
    const result = await cancelOwnRedemption(ROW.id, ROW.person_id);
    expect(result).toMatchObject({ cancelled: false, redemption: { status: "approved" } });
  });
});

describe("no code calls the locked member-session cancel", () => {
  const SRC = path.resolve(import.meta.dirname, "..", "src");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
    });

  it("src never calls rpc(\"kudos_cancel_redemption\") (only the service role may, and it can't act for anyone)", () => {
    const callers = files(SRC).filter((file) => /rpc\(\s*["'`]kudos_cancel_redemption["'`]/.test(readFileSync(file, "utf8")));
    expect(callers).toEqual([]);
    // The check itself finds a call written that way.
    expect(/rpc\(\s*["'`]kudos_cancel_redemption["'`]/.test(`this.db.rpc("kudos_cancel_redemption", {})`)).toBe(true);
    expect(/rpc\(\s*["'`]kudos_cancel_redemption["'`]/.test(`this.db.rpc("kudos_cancel_redemption_for", {})`)).toBe(false);
  });
});
