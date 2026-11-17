import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import type { Redemption } from "@/lib/domain/types";
import { fulfil } from "@/lib/fulfillment/fulfil";
import { deliverGiftCardLink } from "@/lib/redemptions/deliver";
import { notifyAdminsOfRequest, notifyRequester } from "@/lib/redemptions/notify";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeSupabase, MAX_ROWS } from "./fake-supabase";

const pad = (n: number) => String(n).padStart(5, "0");
const person = (n: number) => ({
  id: `p-${pad(n)}`,
  slack_user_id: `U${pad(n)}`,
  email: `person${n}@example.com`,
  display_name: `Person ${pad(n)}`,
  real_name: null,
  avatar_url: null,
  title: null,
  is_active: true,
  is_bot: false,
});

function storeWith(fill: (db: FakeSupabase) => void) {
  const db = new FakeSupabase();
  fill(db);
  return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
}

describe("F6: list reads page past PostgREST's 1000-row cap", () => {
  it("the fake answers at most 1000 rows per request, like max_rows", async () => {
    const { db } = storeWith((db) => db.table("people").push(...Array.from({ length: 1500 }, (_, i) => person(i))));
    const res = await db.from("people").select("*");
    expect((res.data as unknown[]).length).toBe(MAX_ROWS);
  });

  it("listPeople returns all 2,500 people, in name order", async () => {
    const { store, db } = storeWith((db) => db.table("people").push(...Array.from({ length: 2500 }, (_, i) => person(2500 - i))));
    const people = await store.listPeople();
    expect(people).toHaveLength(2500);
    expect(new Set(people.map((p) => p.id)).size).toBe(2500);
    expect(people[0]!.displayName).toBe("Person 00001");
    expect(db.calls.filter((c) => c.table === "people").map((c) => c.range)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("values, celebrations, giving settings and prizes page too", async () => {
    const { store } = storeWith((db) => {
      db.table("values").push(...Array.from({ length: 1200 }, (_, i) => ({ id: `v-${pad(i)}`, name: `Value ${pad(i)}`, emoji: "", description: "", sort_order: i, is_active: true })));
      db.table("celebrations").push(...Array.from({ length: 1300 }, (_, i) => ({ person_id: `p-${pad(i)}`, kind: "birthday", month: 1, day: 1, year: null })));
      db.table("people_giving_settings").push(...Array.from({ length: 1100 }, (_, i) => ({ person_id: `p-${pad(i)}`, can_give: true, allowance: null, reset_period: null, manual_reset_at: null })));
      db.table("prizes").push(
        ...Array.from({ length: 1050 }, (_, i) => ({
          id: `z-${pad(i)}`,
          type: "custom",
          category: "experiences",
          name: `Prize ${pad(i)}`,
          description: "",
          brand: null,
          point_cost: 100,
          stock: null,
          is_published: true,
          is_archived: false,
          is_example: false,
          sort_order: 0,
          created_at: "2026-11-01T00:00:00Z",
        })),
      );
    });
    expect(await store.listTemplates()).toHaveLength(1200);
    expect(await store.listCelebrations()).toHaveLength(1300);
    expect(await store.listPersonGiving()).toHaveLength(1100);
    expect(await store.listPrizes()).toHaveLength(1050);
  });

  it("getPerson reads one row by id", async () => {
    const { store, db } = storeWith((db) => db.table("people").push(...Array.from({ length: 1500 }, (_, i) => person(i))));
    expect(await store.getPerson("p-01400")).toMatchObject({ id: "p-01400", email: "person1400@example.com" });
    expect(await store.getPerson("nobody")).toBeNull();
    expect(db.calls.at(-1)).toMatchObject({ table: "people", filters: [{ op: "eq", column: "id", value: "nobody" }] });
  });
});

describe("F6: single lookups use getPerson, not the whole directory", () => {
  function setup() {
    const store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    store.people.forEach((p, i) => (p.slackUserId = `U0SEED${i}`));
    const listPeople = vi.spyOn(store, "listPeople");
    const getPerson = vi.spyOn(store, "getPerson");
    return { store, listPeople, getPerson, slack: new FakeSlackClient() };
  }
  const someRedemption = (store: MemoryStore, status: Redemption["status"]) => store.redemptions.find((r) => r.status === status)!;

  it("notifyRequester", async () => {
    const { store, listPeople, getPerson, slack } = setup();
    const r = someRedemption(store, "approved");
    expect((await notifyRequester({ store, slack }, r)).sent).toBe(1);
    expect(getPerson).toHaveBeenCalledWith(r.personId);
    expect(listPeople).not.toHaveBeenCalled();
  });

  it("notifyAdminsOfRequest finds the requester by id", async () => {
    const { store, getPerson, slack } = setup();
    store.settings.fulfillmentChannelId = "C0FULFIL";
    const r = someRedemption(store, "requested");
    expect((await notifyAdminsOfRequest({ store, slack }, r)).sent).toBe(1);
    expect(getPerson).toHaveBeenCalledWith(r.personId);
  });

  it("deliverGiftCardLink and fulfil", async () => {
    const { store, listPeople, getPerson, slack } = setup();
    const shipped = { ...someRedemption(store, "approved"), status: "shipped" as const, provider: "tremendous" as const, providerStatus: "placed" as const };
    await deliverGiftCardLink({ store, slack }, shipped, "admin@example.com", {});
    const r = someRedemption(store, "approved");
    await fulfil(store, { redemptionId: r.id, to: "declined", actor: "admin@example.com", note: null, trackingUrl: null, giftCardCode: null, providerRef: null }, {});
    expect(getPerson).toHaveBeenCalledWith(r.personId);
    expect(listPeople).not.toHaveBeenCalled();
  });
});

describe("F18: points_config() for someone who isn't a member", () => {
  it("no row reads as points off (nothing about the settings leaks), a row as before", async () => {
    const { db, store } = storeWith(() => {});
    db.rpcs.set("points_config", () => []);
    expect(await store.getPointsConfig()).toMatchObject({ pointsEnabled: false, monthlyAllowance: 0, pointOptions: [] });
    db.rpcs.set("points_config", () => [
      { points_enabled: true, monthly_allowance: 100, point_options: [25, 10], leaderboard_enabled: true, giving_enabled_default: true, allowance_period: "weekly", allowance_reset_at: null },
    ]);
    expect(await store.getPointsConfig()).toMatchObject({ pointsEnabled: true, monthlyAllowance: 100, pointOptions: [10, 25], allowancePeriod: "weekly" });
  });
});

describe("message templates in the stores", () => {
  const input = { name: "  Curiosity ", emoji: " 🔎 ", templateText: "  Thanks for asking why about ___.\n\nIt helped.  ", sortOrder: 6, isActive: true };

  it("SupabaseStore reads template_text, writes it (trimmed, line breaks kept) and never writes the old description", async () => {
    const { db, store } = storeWith((d) => {
      d.table("values").push({ id: "v-1", name: "Teamwork", emoji: "🤝", description: "Old words", template_text: "Thanks for ___!", sort_order: 1, is_active: true });
    });
    expect(await store.listTemplates()).toEqual([
      { id: "v-1", name: "Teamwork", emoji: "🤝", description: "Old words", templateText: "Thanks for ___!", sortOrder: 1, isActive: true },
    ]);
    const created = await store.createTemplate(input);
    expect(created).toMatchObject({ name: "Curiosity", emoji: "🔎", templateText: "Thanks for asking why about ___.\n\nIt helped." });
    await store.updateTemplate("v-1", { ...input, name: "Teamwork" });
    const writes = db.calls.filter((c) => c.table === "values" && (c.action === "insert" || c.action === "update"));
    expect(writes).toHaveLength(2);
    for (const w of writes) {
      expect(w.payload).toMatchObject({ template_text: "Thanks for asking why about ___.\n\nIt helped." });
      expect(w.payload).not.toHaveProperty("description");
    }
    expect(db.table("values").find((r) => r.id === "v-1")!.description).toBe("Old words");
  });

  it("SupabaseStore deletes a template, and says so when it was already gone", async () => {
    const { db, store } = storeWith((d) => {
      d.table("values").push({ id: "v-1", name: "Teamwork", emoji: "", description: "", template_text: "x", sort_order: 1, is_active: true });
    });
    await store.deleteTemplate("v-1");
    expect(db.table("values")).toHaveLength(0);
    await expect(store.deleteTemplate("v-1")).rejects.toThrow("That template was already deleted.");
  });

  it("MemoryStore mirrors the table: trims, checks the label and text limits, unique labels, delete unlinks kudos", async () => {
    const store = new MemoryStore();
    const created = await store.createTemplate(input);
    expect(created).toMatchObject({ name: "Curiosity", templateText: "Thanks for asking why about ___.\n\nIt helped.", description: "" });
    await expect(store.createTemplate({ ...input, name: "curiosity" })).rejects.toThrow(/already exists/);
    await expect(store.createTemplate({ ...input, name: "x".repeat(81) })).rejects.toThrow(/values_name_check/);
    await expect(store.createTemplate({ ...input, name: "Long", templateText: "y".repeat(1001) })).rejects.toThrow(/values_template_text_length/);
    // Characters, like Postgres: 1,000 emoji fit.
    await expect(store.createTemplate({ ...input, name: "Emoji", templateText: "🎉".repeat(1000) })).resolves.toBeTruthy();

    const teamwork = store.values[0]!;
    store.kudos.push({
      id: "k-1",
      giverId: "p-1",
      recipientIds: ["p-2"],
      templateId: teamwork.id,
      message: "Thanks!",
      source: "modal",
      contextPermalink: null,
      slackChannelId: null,
      slackMessageTs: null,
      createdAt: new Date(),
    });
    await store.deleteTemplate(teamwork.id);
    expect(store.kudos.find((k) => k.id === "k-1")!.templateId).toBeNull();
    expect((await store.listTemplates({ includeInactive: true })).some((t) => t.id === teamwork.id)).toBe(false);
    await expect(store.deleteTemplate(teamwork.id)).rejects.toThrow("That template was already deleted.");
  });
});

describe("super admins in the Supabase store", () => {
  it("setSuperAdmin sends only the flag, and savePersonGiving never sends it, so neither overwrites the other", async () => {
    const { store, db } = storeWith((db) =>
      db.table("people_giving_settings").push({ person_id: "p-1", can_give: false, allowance: 40, reset_period: "weekly", manual_reset_at: "2026-11-11T11:00:00.000Z" }),
    );
    expect(await store.setSuperAdmin("p-1", true)).toEqual({
      personId: "p-1",
      canGive: false,
      allowance: 40,
      resetPeriod: "weekly",
      manualResetAt: new Date("2026-11-11T11:00:00.000Z"),
      isSuperAdmin: true,
    });
    await store.savePersonGiving({ personId: "p-1", canGive: true, allowance: 60, resetPeriod: null });
    expect(await store.getPersonGiving("p-1")).toMatchObject({ canGive: true, allowance: 60, isSuperAdmin: true });
    const upserts = db.calls.filter((c) => c.table === "people_giving_settings" && c.action === "upsert").map((c) => c.payload);
    expect(upserts).toEqual([
      { person_id: "p-1", is_super_admin: true },
      { person_id: "p-1", can_give: true, allowance: 60, reset_period: null },
    ]);
  });

  it("a row from before the migration (no column) reads as not a super admin", async () => {
    const { store } = storeWith((db) => db.table("people_giving_settings").push({ person_id: "p-2", can_give: true, allowance: null, reset_period: null, manual_reset_at: null }));
    expect((await store.getPersonGiving("p-2"))?.isSuperAdmin).toBe(false);
    expect((await store.listPersonGiving())[0]?.isSuperAdmin).toBe(false);
  });
});
