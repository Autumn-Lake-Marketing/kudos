/**
 * Step 5: the weekly recognition reminder. Posts only on the configured weekday in KUDOS_TIMEZONE
 * (default Thursday), once per local week under retries (claimed first, given back if the post
 * fails), a weekday changed mid-week never sends a second one, DMs only to counted teammates who
 * gave nothing this week (once), the coming week's celebrations with opt-outs respected, test mode
 * posts only, and the cron route refuses without CRON_SECRET. Block Kit guarded (FakeSlackClient).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { CelebrationDate, Person } from "@/lib/domain/types";
import { runKudosReminder } from "@/lib/reminders/run";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { GIVE_KUDOS_ACTION_ID } from "@/lib/slack/ids";

const cron = vi.hoisted(() => ({ deps: null as null | { store: MemoryStore; slack: FakeSlackClient; defer: () => void } }));
vi.mock("@/lib/slack/deps", () => ({ getSlackDeps: () => cron.deps }));
const { GET } = await import("@/app/api/cron/kudos-reminder/route");

const TZ = "Asia/Hebron";
const THU = new Date("2026-12-03T09:00:00Z"); // Thursday Dec 3 in Hebron (week of Sun Nov 29)
const person = (id: string, extra: Partial<Person> = {}): Person => ({ id, slackUserId: `U_${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...extra });
const bday = (personId: string, month: number, day: number): CelebrationDate => ({ personId, kind: "birthday", month, day, year: null });

function deps(settings: Record<string, unknown> = {}) {
  const store = new MemoryStore({
    people: [person("ann"), person("ben"), person("cy"), person("guest", { isGuest: true }), person("bot", { isBot: true }), person("gone", { isActive: false }), person("nosl", { slackUserId: null })],
  });
  store.settings = { ...store.settings, kudosChannelId: "C0KUDOS", ...settings };
  return { store, slack: new FakeSlackClient() };
}
const run = (d: ReturnType<typeof deps>, now: Date, force = false) => runKudosReminder(d, { now, timeZone: TZ, force });
const posts = (slack: FakeSlackClient) => slack.posted.filter((m) => m.channel.startsWith("C"));
const dms = (slack: FakeSlackClient) => slack.posted.filter((m) => m.channel.startsWith("U_"));
function kudos(store: MemoryStore, giverId: string, at: Date) {
  store.kudos.push({ id: `k-${store.kudos.length}`, giverId, recipientIds: ["cy"], templateId: null, message: "Thanks!", source: "modal", contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: at });
}

describe("when it posts", () => {
  it("only on the configured weekday in KUDOS_TIMEZONE (default Thursday)", async () => {
    const d = deps();
    expect(await run(d, new Date("2026-12-02T09:00:00Z"))).toEqual({ status: "skipped", detail: "The reminder goes out on Thursdays." });
    expect(await run(d, THU)).toMatchObject({ status: "posted", channel: "C0KUDOS" });
    expect(d.store.settings.lastKudosReminderWeekStart).toBe("2026-11-29");
  });

  it("the local day decides, not UTC's (the week boundary)", async () => {
    const d = deps({ kudosReminderWeekday: 6 });
    // Saturday 23:30 UTC is Sunday 01:30 in Hebron: not Saturday any more.
    expect((await run(d, new Date("2026-11-28T23:30:00Z"))).status).toBe("skipped");
    const sunday = deps({ kudosReminderWeekday: 0 });
    expect(await run(sunday, new Date("2026-11-28T23:30:00Z"))).toMatchObject({ status: "posted" });
    expect(sunday.store.settings.lastKudosReminderWeekStart).toBe("2026-11-29");
  });

  it("DST changes don't skip or repeat it (Hebron: Mar 28 and Oct 24 2026 are Saturdays)", async () => {
    const spring = deps({ kudosReminderWeekday: 6 });
    expect((await run(spring, new Date("2026-03-28T09:00:00Z"))).status).toBe("posted");
    expect(spring.store.settings.lastKudosReminderWeekStart).toBe("2026-03-22");
    expect((await run(spring, new Date("2026-03-28T20:59:00Z"))).status).toBe("skipped");
    const autumn = deps({ kudosReminderWeekday: 6 });
    expect((await run(autumn, new Date("2026-10-24T09:00:00Z"))).status).toBe("posted");
    expect(autumn.store.settings.lastKudosReminderWeekStart).toBe("2026-10-18");
    expect((await run(autumn, new Date("2026-10-24T21:30:00Z"))).status).toBe("skipped");
  });

  it("once per week, even with runs at the same time", async () => {
    const d = deps();
    const results = await Promise.all([run(d, THU), run(d, THU), run(d, new Date(THU.getTime() + 60_000))]);
    expect(results.filter((r) => r.status === "posted")).toHaveLength(1);
    expect(await run(d, new Date(THU.getTime() + 3_600_000))).toEqual({ status: "skipped", detail: "The reminder for the week of 2026-11-29 was already sent." });
    expect(posts(d.slack)).toHaveLength(1);
    expect((await run(d, new Date("2026-12-10T09:00:00Z"))).status).toBe("posted");
  });

  it("a failed post gives the week back, so a retry posts", async () => {
    const d = deps();
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async () => {
      throw new Error("not_in_channel");
    };
    await expect(run(d, THU)).rejects.toThrow("not_in_channel");
    expect(d.store.settings.lastKudosReminderWeekStart).toBeNull();
    d.slack.postMessage = real;
    expect((await run(d, THU)).status).toBe("posted");
  });

  it("a weekday changed mid-week never sends a second reminder that week", async () => {
    const d = deps();
    await run(d, THU);
    d.store.settings.kudosReminderWeekday = 6;
    expect((await run(d, new Date("2026-12-05T09:00:00Z"))).status).toBe("skipped");
    expect((await run(d, new Date("2026-12-12T09:00:00Z"))).status).toBe("posted");
    expect(posts(d.slack)).toHaveLength(2);
  });

  it("turned off, or no channel: nothing; its own channel wins over the kudos channel", async () => {
    expect((await run(deps({ kudosReminderEnabled: false }), THU)).status).toBe("skipped");
    expect((await run(deps({ kudosChannelId: null }), THU)).status).toBe("skipped");
    const d = deps({ kudosReminderChannelId: "C0REMIND1" });
    expect(await run(d, THU)).toMatchObject({ status: "posted", channel: "C0REMIND1" });
  });

  it("test mode posts whatever the day, without the marker or DMs", async () => {
    const d = deps({ kudosReminderDmEnabled: true, kudosReminderEnabled: false });
    expect((await run(d, new Date("2026-12-01T09:00:00Z"), true)).status).toBe("posted");
    expect(d.store.settings.lastKudosReminderWeekStart).toBeNull();
    expect(dms(d.slack)).toEqual([]);
  });
});

describe("what it posts", () => {
  it("a nudge, this week's kudos so far and the Give kudos button", async () => {
    const d = deps({ kudosReminderIncludeUpcoming: false });
    kudos(d.store, "ann", new Date("2026-11-30T10:00:00Z"));
    kudos(d.store, "ben", new Date("2026-12-02T10:00:00Z"));
    kudos(d.store, "ben", new Date("2026-11-28T10:00:00Z")); // last week
    const result = await run(d, THU);
    const post = posts(d.slack)[0]!;
    expect(post.text).toContain("2 kudos shared this week so far");
    expect(JSON.stringify(post.blocks)).toContain(`"action_id":"${GIVE_KUDOS_ACTION_ID}"`);
    expect(JSON.stringify(post.blocks)).not.toContain("Coming up");
    expect(result.status).toBe("posted");
  });

  it("the coming week's celebrations: opt-outs left out, names not pings, never a birth year", async () => {
    const d = deps();
    d.store.celebrations = [bday("ann", 12, 4), bday("ben", 12, 5), bday("cy", 12, 20), { personId: "cy", kind: "work_anniversary", month: 12, day: 6, year: 2021 }, bday("guest", 12, 4)];
    d.store.celebrationPrefs = [{ personId: "ben", birthdayPost: false, anniversaryPost: true }];
    await run(d, THU);
    const text = JSON.stringify(posts(d.slack)[0]!.blocks);
    expect(text).toContain("Coming up");
    expect(text).toContain("Fri, Dec 4: :birthday: *ann*'s birthday");
    expect(text).toContain("Sun, Dec 6: :confetti_ball: *cy*, 5 years with the team");
    expect(text).not.toContain("ben");
    expect(text).not.toContain("guest");
    expect(text).not.toContain("Dec 20");
    expect(text).not.toContain("<@");
    expect(text).not.toMatch(/\b(19|20)\d\d\b/);
  });

  it("if the opt-outs can't be read, nothing is posted and the week is given back (never fails open)", async () => {
    const d = deps();
    d.store.celebrations = [bday("ben", 12, 4)];
    d.store.celebrationPrefs = [{ personId: "ben", birthdayPost: false, anniversaryPost: true }];
    d.store.listCelebrationPrefs = async () => {
      throw new Error("timeout");
    };
    await expect(run(d, THU)).rejects.toThrow("timeout");
    expect(d.slack.posted).toEqual([]);
    expect(d.store.settings.lastKudosReminderWeekStart).toBeNull();
  });

  it("no celebration lines while celebrations are off", async () => {
    const d = deps({ celebrationsEnabled: false });
    d.store.celebrations = [bday("ann", 12, 4)];
    await run(d, THU);
    expect(JSON.stringify(posts(d.slack)[0]!.blocks)).not.toContain("Coming up");
  });
});

describe("the DMs", () => {
  it("only to counted teammates who gave nothing since the week started, once per week; no points words", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    kudos(d.store, "ann", new Date("2026-11-30T10:00:00Z"));
    kudos(d.store, "ben", new Date("2026-11-28T10:00:00Z")); // last week only
    expect(await run(d, THU)).toMatchObject({ status: "posted", dms: 2 });
    expect(dms(d.slack).map((m) => m.channel).sort()).toEqual(["U_ben", "U_cy"]);
    expect(JSON.stringify(dms(d.slack))).not.toMatch(/point/i);
    expect(JSON.stringify(dms(d.slack)[0]!.blocks)).toContain(GIVE_KUDOS_ACTION_ID);
    await run(d, new Date(THU.getTime() + 3_600_000));
    expect(dms(d.slack)).toHaveLength(2);
  });

  it("off by default", async () => {
    const d = deps();
    await run(d, THU);
    expect(dms(d.slack)).toEqual([]);
  });

  it("every quiet teammate gets one, however many (no cap that would drop the rest for the week)", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    for (let i = 0; i < 600; i++) d.store.people.push(person(`p${i}`));
    expect(await run(d, THU)).toMatchObject({ status: "posted", dms: 603 });
  });

  it("DMs a run couldn't send go out on a later day of the same week, once each", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async (m) => {
      if (m.channel === "U_ben") throw new Error("ratelimited");
      return real(m);
    };
    expect(await run(d, THU)).toMatchObject({ status: "posted", dms: 2 });
    d.slack.postMessage = real;
    expect(await run(d, new Date("2026-12-04T09:00:00Z"))).toMatchObject({ status: "skipped", dms: 1 });
    expect(await run(d, new Date("2026-12-05T09:00:00Z"))).toEqual({ status: "skipped", detail: "The reminder goes out on Thursdays." });
    expect(dms(d.slack).map((m) => m.channel).sort()).toEqual(["U_ann", "U_ben", "U_cy"]);
    // A new week starts fresh, and its DMs wait for its own post.
    expect(await run(d, new Date("2026-12-07T09:00:00Z"))).toEqual({ status: "skipped", detail: "The reminder goes out on Thursdays." });
  });

  it("no DMs for a week with no DM rows: its post may still be going out, never went out, or DMs were switched on later", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    d.store.settings.lastKudosReminderWeekStart = "2026-11-29"; // held by a run that may still be posting
    expect(await run(d, THU)).toEqual({ status: "skipped", detail: "The reminder for the week of 2026-11-29 was already sent." });
    expect(await run(d, new Date("2026-12-04T09:00:00Z"))).toEqual({ status: "skipped", detail: "The reminder goes out on Thursdays." });
    // Posted with DMs off, then DMs switched on the next day: no DMs that week.
    const later = deps();
    await run(later, THU);
    later.store.settings.kudosReminderDmEnabled = true;
    await run(later, new Date("2026-12-04T09:00:00Z"));
    expect(dms(d.slack)).toEqual([]);
    expect(dms(later.slack)).toEqual([]);
  });

  it("the reminder day's own re-run sends what a refused DM left (the post went out: there are DM rows)", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async (m) => {
      if (m.channel === "U_cy") throw new Error("ratelimited");
      return real(m);
    };
    await run(d, THU);
    d.slack.postMessage = real;
    expect(await run(d, new Date(THU.getTime() + 3_600_000))).toMatchObject({ status: "skipped", dms: 1 });
    expect(dms(d.slack).map((m) => m.channel).sort()).toEqual(["U_ann", "U_ben", "U_cy"]);
  });

  it("a Saturday reminder's leftover DMs go out on Sunday (the next week's first day) only", async () => {
    const d = deps({ kudosReminderDmEnabled: true, kudosReminderWeekday: 6 });
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async (m) => {
      if (m.channel === "U_ben") throw new Error("ratelimited");
      return real(m);
    };
    expect(await run(d, new Date("2026-12-05T09:00:00Z"))).toMatchObject({ status: "posted", dms: 2 });
    d.slack.postMessage = real;
    expect(await run(d, new Date("2026-12-06T09:00:00Z"))).toMatchObject({ status: "skipped", dms: 1 });
    expect(await run(d, new Date("2026-12-07T09:00:00Z"))).toEqual({ status: "skipped", detail: "The reminder goes out on Saturdays." });
    expect(dms(d.slack).map((m) => m.channel).sort()).toEqual(["U_ann", "U_ben", "U_cy"]);
  });

  it("a DM claimed by a run that was cut off waits out its 5-minute lease, then goes once", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    let clock = THU;
    d.store.now = () => clock;
    const real = d.slack.postMessage.bind(d.slack);
    // Cut off: ann's claim is taken but her DM never sent, and nothing gives the lease back.
    d.slack.postMessage = async (m) => {
      if (m.channel === "U_ann") return new Promise(() => undefined);
      return real(m);
    };
    void run(d, THU);
    await new Promise((r) => setTimeout(r, 20));
    d.slack.postMessage = real;
    clock = new Date(THU.getTime() + 60_000);
    await run(d, clock);
    expect(dms(d.slack).map((m) => m.channel)).not.toContain("U_ann");
    clock = new Date(THU.getTime() + 6 * 60_000);
    expect(await run(d, clock)).toMatchObject({ dms: 1 });
    await run(d, new Date(THU.getTime() + 7 * 60_000));
    expect(dms(d.slack).filter((m) => m.channel === "U_ann")).toHaveLength(1);
  });

  it("a post that went out but couldn't list or claim a single DM still owes them: the next run sends them", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    const realList = MemoryStore.prototype.listReminderDms.bind(d.store);
    d.store.listReminderDms = async () => {
      throw new Error("blip");
    };
    expect(await run(d, THU)).toMatchObject({ status: "posted", errors: ["dm list: Error"] });
    expect(d.store.settings.lastKudosReminderDmWeekStart).toBe("2026-11-29");
    expect(dms(d.slack)).toEqual([]);
    d.store.listReminderDms = realList;
    expect(await run(d, new Date("2026-12-04T09:00:00Z"))).toMatchObject({ status: "skipped", dms: 3 });
  });

  it("a Sunday reminder doesn't also send last week's leftovers: one nudge each, and the post comes first", async () => {
    const d = deps({ kudosReminderDmEnabled: true, kudosReminderWeekday: 0 });
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async (m) => {
      if (m.channel === "U_ben") throw new Error("ratelimited");
      return real(m);
    };
    await run(d, new Date("2026-11-29T09:00:00Z")); // Sunday: ben's DM refused
    d.slack.postMessage = real;
    expect(await run(d, new Date("2026-12-06T09:00:00Z"))).toMatchObject({ status: "posted", dms: 3 }); // next Sunday
    expect(dms(d.slack).filter((m) => m.channel === "U_ben")).toHaveLength(1);
  });

  it("two runs sending at once DM each person once", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async (m) => {
      if (m.channel.startsWith("U_")) throw new Error("ratelimited");
      return real(m);
    };
    await run(d, THU); // posted; every DM refused, every lease given back
    d.slack.postMessage = real;
    await Promise.all([run(d, new Date("2026-12-04T09:00:00Z")), run(d, new Date("2026-12-04T09:00:01Z"))]);
    expect(dms(d.slack).map((m) => m.channel).sort()).toEqual(["U_ann", "U_ben", "U_cy"]);
  });

  it("a failed DM doesn't stop the others or undo the post", async () => {
    const d = deps({ kudosReminderDmEnabled: true });
    const real = d.slack.postMessage.bind(d.slack);
    d.slack.postMessage = async (m) => {
      if (m.channel === "U_ann") throw new Error("cannot_dm_bot");
      return real(m);
    };
    const result = await run(d, THU);
    expect(result).toMatchObject({ status: "posted", dms: 2, errors: ["dm ann: Error"] });
  });
});

describe("the cron route", () => {
  const SECRET = "test-cron-secret-not-real";
  const req = (authorization?: string) => new Request("https://kudos.example.com/api/cron/kudos-reminder", { headers: authorization ? { authorization } : {} });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(THU);
    vi.stubEnv("CRON_SECRET", SECRET);
    vi.stubEnv("KUDOS_TIMEZONE", TZ);
    const d = deps();
    cron.deps = { ...d, defer: () => {} };
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("refuses without the secret and posts nothing", async () => {
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer wrong"))).status).toBe(401);
    expect(cron.deps!.slack.posted).toHaveLength(0);
  });

  it("runs with the secret", async () => {
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "posted" });
    expect(cron.deps!.slack.posted).toHaveLength(1);
  });
});
