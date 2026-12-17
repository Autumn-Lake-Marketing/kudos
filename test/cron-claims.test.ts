import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { runDailyCelebrations } from "@/lib/celebrations/run";
import { MemoryStore } from "@/lib/data/memory-store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import type { Kudos } from "@/lib/domain/types";
import { runWeeklyRecap } from "@/lib/recap/run";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { FakeSupabase } from "./fake-supabase";

const TZ = "Asia/Hebron";
const sunday = new Date("2026-11-15T06:00:00Z");
const birthdayMorning = new Date("2026-03-14T05:00:00Z");

function setup() {
  const kudos: Kudos = {
    id: "k1",
    giverId: "p1",
    recipientIds: ["p2"],
    templateId: null,
    message: "thanks",
    source: "modal",
    contextPermalink: null,
    slackChannelId: null,
    slackMessageTs: null,
    createdAt: new Date("2026-11-10T10:00:00Z"),
  };
  const store = new MemoryStore({
    kudos: [kudos],
    people: [{ id: "p1", slackUserId: "U1", email: "ari@example.com", displayName: "Ari", realName: "Ari Example", avatarUrl: null, title: null, isActive: true, isBot: false }],
    celebrations: [{ personId: "p1", kind: "birthday", month: 3, day: 14, year: null }],
  });
  store.settings = { ...store.settings, kudosChannelId: "C0KUDOS" };
  return { store, slack: new FakeSlackClient() };
}

const jobs = [
  { name: "weekly recap", run: runWeeklyRecap, now: sunday, marker: "lastRecapWeekStart" as const, key: "2026-11-08" },
  { name: "celebrations", run: runDailyCelebrations, now: birthdayMorning, marker: "lastCelebrationsDate" as const, key: "2026-03-14" },
];

describe.each(jobs)("F4: $name posts once", ({ run, now, marker, key }) => {
  it("two overlapping cron runs post once", async () => {
    const deps = setup();
    const results = await Promise.all([run(deps, { now, timeZone: TZ }), run(deps, { now, timeZone: TZ })]);
    expect(results.map((r) => r.status).sort()).toEqual(["posted", "skipped"]);
    expect(deps.slack.posted).toHaveLength(1);
    expect(deps.store.settings[marker]).toBe(key);
  });

  it("a failed post gives the claim back, and the next run posts", async () => {
    const deps = setup();
    deps.store.settings = { ...deps.store.settings, [marker]: "2000-01-01" };
    deps.slack.failPostsTo.add("C0KUDOS");
    await expect(run(deps, { now, timeZone: TZ })).rejects.toThrow(/fake post to C0KUDOS failed/);
    expect(deps.store.settings[marker]).toBe("2000-01-01");
    deps.slack.failPostsTo.clear();
    expect((await run(deps, { now, timeZone: TZ })).status).toBe("posted");
    expect(deps.slack.posted).toHaveLength(1);
  });

  it("a settings write that fails after the post can't cause a repost", async () => {
    const deps = setup();
    // The marker is written before posting now; a later settings write never decides a repost.
    vi.spyOn(deps.store, "updateSettings").mockRejectedValue(new Error("update settings: connection reset"));
    await run(deps, { now, timeZone: TZ }).catch(() => undefined);
    await run(deps, { now, timeZone: TZ }).catch(() => undefined);
    expect(deps.slack.posted).toHaveLength(1);
  });

  it("test mode (force) still posts and leaves the marker alone", async () => {
    const deps = setup();
    deps.store.settings = { ...deps.store.settings, [marker]: key };
    expect((await run(deps, { now, timeZone: TZ, force: true })).status).toBe("posted");
    expect(deps.store.settings[marker]).toBe(key);
  });
});

describe("F4: nothing to celebrate gives the day back", () => {
  it("so a run later that day can still post", async () => {
    const deps = setup();
    const empty = new Date("2026-03-15T05:00:00Z");
    expect((await runDailyCelebrations(deps, { now: empty, timeZone: TZ })).status).toBe("skipped");
    expect(deps.store.settings.lastCelebrationsDate).toBeNull();
  });
});

describe("F4: SupabaseStore claims with one conditional update", () => {
  function store(current: string | null) {
    const db = new FakeSupabase();
    db.table("settings").push({ id: true, last_recap_week_start: current, last_celebrations_date: null });
    return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
  }

  it("the first claim wins, a second one for the same week doesn't", async () => {
    const { db, store: s } = store("2026-11-01");
    expect(await s.claimRunMarker("lastRecapWeekStart", "2026-11-08")).toBe(true);
    expect(await s.claimRunMarker("lastRecapWeekStart", "2026-11-08")).toBe(false);
    expect(db.calls[0]).toMatchObject({
      table: "settings",
      action: "update",
      payload: { last_recap_week_start: "2026-11-08" },
      filters: [
        { op: "eq", column: "id", value: true },
        { op: "or", value: "last_recap_week_start.is.null,last_recap_week_start.neq.2026-11-08" },
      ],
    });
  });

  it("a never-posted marker (null) can be claimed, and released back to null", async () => {
    const { db, store: s } = store(null);
    expect(await s.claimRunMarker("lastRecapWeekStart", "2026-11-08")).toBe(true);
    await s.releaseRunMarker("lastRecapWeekStart", "2026-11-08", null);
    expect(db.table("settings")[0]!.last_recap_week_start).toBeNull();
    // Releasing someone else's newer claim changes nothing.
    await s.claimRunMarker("lastRecapWeekStart", "2026-11-15");
    await s.releaseRunMarker("lastRecapWeekStart", "2026-11-08", null);
    expect(db.table("settings")[0]!.last_recap_week_start).toBe("2026-11-15");
  });
});
