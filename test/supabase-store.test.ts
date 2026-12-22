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

  it("kudos types, celebrations, giving settings and prizes page too", async () => {
    const { store } = storeWith((db) => {
      db.table("kudos_types").push(
        ...Array.from({ length: 1200 }, (_, i) => ({ id: `t-${pad(i)}`, title: `Type ${pad(i)}`, color: "#5B45C9", image_path: null, image_url: null, permission: "all_members", is_active: true, sort_order: i, builtin_key: null, created_by: null })),
      );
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
    expect(await store.listKudosTypes()).toHaveLength(1200);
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

  it("reads the giving mode (missing before the roles migration = everyone)", async () => {
    const { db, store } = storeWith(() => {});
    const row = { points_enabled: true, monthly_allowance: 100, point_options: [10], leaderboard_enabled: true, giving_enabled_default: true, allowance_period: "monthly", allowance_reset_at: null };
    db.rpcs.set("points_config", () => [row]);
    expect((await store.getPointsConfig()).givingMode).toBe("everyone");
    db.rpcs.set("points_config", () => [{ ...row, giving_mode: "admins_only" }]);
    expect((await store.getPointsConfig()).givingMode).toBe("admins_only");
    db.rpcs.set("points_config", () => [{ ...row, giving_mode: "nobody" }]);
    expect((await store.getPointsConfig()).givingMode).toBe("everyone");
  });
});

describe("kudos types and GIFs in the Supabase store", () => {
  const typeRow = (extra: Record<string, unknown> = {}) => ({
    id: "00000000-0000-4000-8000-0000000000a1",
    title: "Teamwork",
    color: "#0E7490",
    image_path: null,
    image_url: "/kudos-types/puzzle.svg",
    permission: "all_members",
    is_active: true,
    sort_order: -5,
    builtin_key: "teamwork",
    created_by: "built-in",
    emoji: "🤝",
    gif_keywords: "teamwork",
    legacy_value_id: "00000000-0000-4000-8000-000000000001",
    kudos_type_messages: [
      { id: "m2", body: "Second.", sort_order: 1, is_active: true },
      { id: "m1", body: "First.", sort_order: 0, is_active: true },
      { id: "m3", body: "Turned off.", sort_order: 2, is_active: false },
    ],
    ...extra,
  });

  it("reads a type with its messages (in order, active ones) in the same request", async () => {
    const { db, store } = storeWith((d) => d.table("kudos_types").push(typeRow()));
    const [type] = await store.listKudosTypes();
    expect(type).toMatchObject({ title: "Teamwork", emoji: "🤝", gifKeywords: "teamwork", legacyValueId: "00000000-0000-4000-8000-000000000001" });
    expect(type!.messages.map((m) => m.body)).toEqual(["First.", "Second."]);
    expect(db.calls.find((c) => c.table === "kudos_types")!.select).toBe("*, kudos_type_messages(id, body, sort_order, is_active)");
    // A database before the migration (no columns yet) still reads.
    const old = storeWith((d) => d.table("kudos_types").push({ ...typeRow(), emoji: undefined, gif_keywords: undefined, legacy_value_id: undefined, kudos_type_messages: undefined }));
    expect((await old.store.listKudosTypes())[0]).toMatchObject({ emoji: "", gifKeywords: "", legacyValueId: null, messages: [] });
  });

  it("saves a type and its messages in one call (kudos_save_type()), the image only when it changes", async () => {
    const { db, store } = storeWith((d) => d.table("kudos_types").push(typeRow()));
    db.rpcs.set("kudos_save_type", () => ({ id: "00000000-0000-4000-8000-0000000000a1" }));
    await store.saveKudosType("00000000-0000-4000-8000-0000000000a1", { title: " Teamwork ", color: "#0E7490", permission: "all_members", isActive: true, emoji: " 🤝 ", gifKeywords: " team ", messages: [" One. ", "Two."], actor: "a@example.com" });
    const call = db.calls.find((c) => c.action === "rpc")!;
    expect(call.payload).toEqual({
      p_id: "00000000-0000-4000-8000-0000000000a1",
      p_type: { title: "Teamwork", color: "#0E7490", permission: "all_members", is_active: true, emoji: "🤝", gif_keywords: "team" },
      p_messages: ["One.", "Two."],
    });
    await store.saveKudosType(null, { title: "New", color: "#0E7490", permission: "all_members", isActive: true, emoji: "", gifKeywords: "", messages: ["Hi."], image: { path: "types/x.png", url: null }, actor: "a@example.com" });
    expect(db.calls.filter((c) => c.action === "rpc").at(-1)!.payload).toMatchObject({ p_id: null, p_type: { image_path: "types/x.png", image_url: null, created_by: "a@example.com" } });
  });

  it("adds a GIF to a kudos through kudos_set_gif() and reads it back with the kudos", async () => {
    const { db, store } = storeWith((d) =>
      d.table("kudos").push({ id: "k-1", giver_id: "p-1", value_id: null, message: "x", source: "modal", context_permalink: null, slack_channel_id: null, slack_message_ts: null, created_at: "2026-12-01T00:00:00Z", kudos_recipients: [], gif_provider: "curated", gif_id: "g1", gif_url: "https://example.supabase.co/a.gif", gif_preview_url: null, gif_alt: "Yay" }),
    );
    db.rpcs.set("kudos_set_gif", () => ({ set: true }));
    expect(await store.setKudosGif({ kudosId: "k-2", giverId: "p-1", gif: { provider: "klipy", id: "9", url: "https://static.klipy.com/a.gif", previewUrl: "https://static.klipy.com/b.gif", alt: "Hi" } })).toEqual({ set: true });
    expect(db.calls.find((c) => c.action === "rpc")!.payload).toEqual({ p_kudos_id: "k-2", p_giver_id: "p-1", p_provider: "klipy", p_id: "9", p_url: "https://static.klipy.com/a.gif", p_preview_url: "https://static.klipy.com/b.gif", p_alt: "Hi" });
    const [kudos] = await store.listKudos();
    expect(kudos!.gif).toEqual({ provider: "curated", id: "g1", url: "https://example.supabase.co/a.gif", previewUrl: null, alt: "Yay" });
  });

  it("GIF settings: the row, the defaults when there's no row, and an error (never 'everything on') when the read fails", async () => {
    const empty = storeWith(() => {});
    expect((await empty.store.getGifSettings()).gifsEnabled).toBe(true);
    const broken = storeWith(() => {});
    (broken.store as unknown as { db: { from: () => unknown } }).db.from = () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "down" } }) }) }) });
    await expect(broken.store.getGifSettings()).rejects.toThrow("read GIF settings: down");
    const { store } = storeWith((d) =>
      d.table("kudos_gif_settings").push({ id: true, gifs_enabled: false, match_message: false, announce_recap: false, announce_reminder: true, announce_reminder_dm: false, announce_celebrations: true, announce_challenges: false, announce_surveys: true, last_announcement_gif_id: "g-9" }),
    );
    expect(await store.getGifSettings()).toEqual({
      gifsEnabled: false,
      matchMessage: false,
      announce: { recap: false, reminder: true, reminder_dm: false, celebrations: true, challenges: false, surveys: true },
      lastAnnouncementGifId: "g-9",
    });
  });
});

describe("roles in the Supabase store (super admins, from the roles migration on)", () => {
  it("setRole sends only the role, and savePersonGiving never sends it, so neither overwrites the other", async () => {
    const { store, db } = storeWith((db) =>
      db.table("people_giving_settings").push({ person_id: "p-1", can_give: false, allowance: 40, reset_period: "weekly", manual_reset_at: "2026-11-11T11:00:00.000Z", role: "member" }),
    );
    expect(await store.setRole("p-1", "super_admin")).toEqual({
      personId: "p-1",
      canGive: false,
      allowance: 40,
      resetPeriod: "weekly",
      manualResetAt: new Date("2026-11-11T11:00:00.000Z"),
      role: "super_admin",
    });
    await store.savePersonGiving({ personId: "p-1", canGive: true, allowance: 60, resetPeriod: null });
    expect(await store.getPersonGiving("p-1")).toMatchObject({ canGive: true, allowance: 60, role: "super_admin" });
    await store.setRole("p-1", "admin");
    expect(await store.getPersonGiving("p-1")).toMatchObject({ canGive: true, allowance: 60, role: "admin" });
    const upserts = db.calls.filter((c) => c.table === "people_giving_settings" && c.action === "upsert").map((c) => c.payload);
    expect(upserts).toEqual([
      { person_id: "p-1", role: "super_admin" },
      { person_id: "p-1", can_give: true, allowance: 60, reset_period: null },
      { person_id: "p-1", role: "admin" },
    ]);
  });

  it("a row from before the super admins migration (no flag, no role) reads as a member", async () => {
    const { store } = storeWith((db) => db.table("people_giving_settings").push({ person_id: "p-2", can_give: true, allowance: null, reset_period: null, manual_reset_at: null }));
    expect((await store.getPersonGiving("p-2"))?.role).toBe("member");
    expect((await store.listPersonGiving())[0]?.role).toBe("member");
  });

  it("before the roles migration the old flag still reads as super admin; an unknown role reads as member", async () => {
    const { store } = storeWith((db) => {
      db.table("people_giving_settings").push({ person_id: "p-3", can_give: null, allowance: null, reset_period: null, manual_reset_at: null, is_super_admin: true });
      db.table("people_giving_settings").push({ person_id: "p-4", can_give: null, allowance: null, reset_period: null, manual_reset_at: null, role: "owner" });
    });
    expect((await store.getPersonGiving("p-3"))?.role).toBe("super_admin");
    expect((await store.getPersonGiving("p-4"))?.role).toBe("member");
  });
});

describe("the admin layout build's tables (request notifications)", () => {
  it("notification settings: the defaults with no row, saved with an upsert on person_id, read back", async () => {
    const { store, db } = storeWith(() => {});
    expect(await store.getNotificationPrefs("p-1")).toEqual({ personId: "p-1", requestSlack: true, requestEmail: true, requestDigest: true, updatedAt: null });
    const saved = await store.saveNotificationPrefs({ personId: "p-1", requestSlack: false, requestEmail: true });
    expect(saved).toMatchObject({ personId: "p-1", requestSlack: false, requestEmail: true });
    expect(saved.updatedAt).toBeInstanceOf(Date);
    const upsert = db.calls.find((c) => c.table === "kudos_notification_prefs" && c.action === "upsert")!;
    expect(upsert.options).toEqual({ onConflict: "person_id" });
    expect(upsert.payload).toMatchObject({ person_id: "p-1", request_slack: false, request_email: true });
    // A digest switch left out isn't written (the saved one stays); given, it is.
    expect(upsert.payload).not.toHaveProperty("request_digest");
    expect(await store.saveNotificationPrefs({ personId: "p-1", requestSlack: false, requestEmail: true, requestDigest: false })).toMatchObject({ requestDigest: false });
    await store.saveNotificationPrefs({ personId: "p-1", requestSlack: true, requestEmail: false });
    expect(await store.listNotificationPrefs()).toEqual([expect.objectContaining({ personId: "p-1", requestSlack: true, requestEmail: false })]);
  });

  it("a reminder is claimed through kudos_claim_request_reminder(), marked sent, or its lease given back (unsent rows only)", async () => {
    const { store, db } = storeWith((db) => db.table("kudos_request_reminders").push({ redemption_id: "r-1", stage: "requested", claimed_at: "2026-12-15T10:00:00Z", sent_at: null }));
    const answers = [true, false];
    db.rpcs.set("kudos_claim_request_reminder", () => answers.shift());
    expect(await store.claimRequestReminder("r-1", "requested")).toBe(true);
    expect(await store.claimRequestReminder("r-1", "requested")).toBe(false);
    expect(db.calls.filter((c) => c.action === "rpc").map((c) => c.payload)).toEqual([
      { p_redemption: "r-1", p_stage: "requested" },
      { p_redemption: "r-1", p_stage: "requested" },
    ]);
    await store.releaseRequestReminder("r-1", "requested");
    expect(db.table("kudos_request_reminders")[0]).toMatchObject({ claimed_at: "-infinity", sent_at: null });
    await store.markRequestReminderSent("r-1", "requested");
    expect(db.table("kudos_request_reminders")[0]!.sent_at).toEqual(expect.any(String));
    // Both only ever touch an unsent row.
    for (const action of ["update"]) {
      const writes = db.calls.filter((c) => c.table === "kudos_request_reminders" && c.action === action);
      expect(writes).toHaveLength(2);
      for (const w of writes) expect(JSON.stringify(w.filters)).toContain("sent_at");
    }
  });
});
