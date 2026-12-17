import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { Kudos } from "@/lib/domain/types";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { runWeeklyRecap } from "./run";

const TZ = "Asia/Hebron";
const cronTime = new Date("2026-11-15T06:00:00Z"); // Sunday 08:00 in Hebron

function kudos(id: string, createdAt: string, recipientIds = ["p2"]): Kudos {
  return {
    id,
    giverId: "p1",
    recipientIds,
    templateId: null,
    message: "thanks",
    source: "modal",
    contextPermalink: null,
    slackChannelId: null,
    slackMessageTs: null,
    createdAt: new Date(createdAt),
  };
}

function setup(settings = {}) {
  const store = new MemoryStore({
    kudos: [kudos("a", "2026-11-09T10:00:00Z"), kudos("b", "2026-11-12T10:00:00Z"), kudos("old", "2026-11-02T10:00:00Z")],
  });
  store.settings = { ...store.settings, kudosChannelId: "C0KUDOS", ...settings };
  return { store, slack: new FakeSlackClient() };
}

describe("runWeeklyRecap", () => {
  it("posts last week's recap to the kudos channel once, even if cron retries", async () => {
    const deps = setup();
    const first = await runWeeklyRecap(deps, { now: cronTime, timeZone: TZ });
    expect(first).toMatchObject({ status: "posted", channel: "C0KUDOS" });
    expect(deps.slack.posted).toHaveLength(1);
    expect(deps.slack.posted[0]!.text).toContain("2 kudos shared");
    expect(deps.store.settings.lastRecapWeekStart).toBe("2026-11-08");

    const retry = await runWeeklyRecap(deps, { now: new Date(cronTime.getTime() + 60_000), timeZone: TZ });
    expect(retry.status).toBe("skipped");
    expect(deps.slack.posted).toHaveLength(1);
  });

  it("test mode (force) posts again without moving the marker", async () => {
    const deps = setup({ lastRecapWeekStart: "2026-11-08" });
    expect((await runWeeklyRecap(deps, { now: cronTime, timeZone: TZ, force: true })).status).toBe("posted");
    expect(deps.slack.posted).toHaveLength(1);
  });

  it("time machine: running 'as of' another date reports on that date's previous week", async () => {
    const deps = setup();
    await runWeeklyRecap(deps, { now: new Date("2026-11-08T06:00:00Z"), timeZone: TZ, force: true });
    expect(deps.slack.posted[0]!.text).toContain("Nov 1 – Nov 7, 2026): 1 kudos shared");
  });

  it("posts the nudge for an empty week", async () => {
    const deps = setup();
    await runWeeklyRecap(deps, { now: new Date("2026-11-29T06:00:00Z"), timeZone: TZ });
    expect(deps.slack.posted[0]!.text).toContain("no kudos yet");
  });

  it("skips when turned off or no channel is set", async () => {
    const off = setup({ weeklyRecapEnabled: false });
    expect((await runWeeklyRecap(off, { now: cronTime, timeZone: TZ })).status).toBe("skipped");
    const noChannel = setup({ kudosChannelId: null });
    expect((await runWeeklyRecap(noChannel, { now: cronTime, timeZone: TZ, force: true })).status).toBe("skipped");
    expect(off.slack.posted.length + noChannel.slack.posted.length).toBe(0);
  });
});
