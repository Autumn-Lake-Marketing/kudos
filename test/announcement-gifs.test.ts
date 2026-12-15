import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import type { CelebrationDate, Person } from "@/lib/domain/types";
import { announcementGif, pickAnnouncementGif, postWithGif, withAnnouncementGif } from "@/lib/gifs/announce";
import { runDailyCelebrations } from "@/lib/celebrations/run";
import { runWeeklyRecap } from "@/lib/recap/run";
import { runKudosReminder } from "@/lib/reminders/run";
import { assertValidBlocks } from "@/lib/slack/blockkit";
import { SlackApiError } from "@/lib/slack/client";
import { FakeSlackClient } from "@/lib/slack/fake-client";

/**
 * GIFs on the Kudos bot's own posts (the addendum): one of the admins' pool GIFs, above the post's
 * buttons, only while that post type's switch is on and the pool has GIFs, never the one used
 * last, never a GIF service; no pool or any problem = the post exactly as before.
 */

const SUPABASE = "https://abcd1234.supabase.co";
const STORAGE = `${SUPABASE}/storage/v1/object/public/kudos-type-images`;
const TZ = "Asia/Hebron";
const THU = new Date("2026-12-03T09:00:00Z");
const person = (id: string): Person => ({ id, slackUserId: `U_${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
  vi.stubEnv("KUDOS_GIF_PROVIDER", "");
});
afterEach(() => vi.unstubAllEnvs());

function setup(poolSize = 3) {
  const store = new MemoryStore({ people: [person("ann"), person("ben"), person("cy")] });
  store.settings = { ...store.settings, kudosChannelId: "C0KUDOS", kudosReminderDmEnabled: true, celebrationsEnabled: true };
  store.curatedGifUrl = (g) => (g.imagePath ? `${STORAGE}/${g.imagePath}` : g.imageUrl);
  for (let i = 0; i < poolSize; i += 1) store.curatedGifs.push({ id: `pool-${i}`, typeId: null, imagePath: `gifs/pool-${i}.gif`, imageUrl: null, alt: `Party ${i}`, isActive: true, sortOrder: i });
  return { store, slack: new FakeSlackClient() };
}
const gifIn = (message: { blocks?: Record<string, unknown>[] }) => message.blocks?.filter((b) => b.type === "image").map((b) => String(b.image_url)) ?? [];

describe("picking the GIF", () => {
  it("at random, never the last one used when there's another; one GIF is always that one; none is null", () => {
    const gifs = [{ id: "a" }, { id: "b" }, { id: "c" }];
    for (let i = 0; i < 20; i += 1) expect(pickAnnouncementGif(gifs, "b", () => i / 20)!.id).not.toBe("b");
    expect(pickAnnouncementGif(gifs, null, () => 0.99)!.id).toBe("c");
    expect(pickAnnouncementGif([{ id: "a" }], "a")!.id).toBe("a");
    expect(pickAnnouncementGif([], "a")).toBeNull();
  });

  it("announcementGif(): only while the switch is on and the pool has allowlisted GIFs; remembers the pick", async () => {
    const { store } = setup(2);
    const first = await announcementGif(store, "recap", { random: () => 0 });
    expect(first).toEqual({ id: "pool-0", url: `${STORAGE}/gifs/pool-0.gif`, alt: "Party 0" });
    expect(store.gifSettings.lastAnnouncementGifId).toBe("pool-0");
    expect((await announcementGif(store, "recap", { random: () => 0 }))!.id).toBe("pool-1");
    await store.saveGifSettings({ announce: { recap: false } as never });
    expect(await announcementGif(store, "recap")).toBeNull();
    expect(await announcementGif(setup(0).store, "reminder")).toBeNull();
    // Inactive, or off the allowlist: never used.
    const odd = setup(0).store;
    odd.curatedGifs.push({ id: "x", typeId: null, imagePath: null, imageUrl: "https://evil.example.com/x.gif", alt: "", isActive: true, sortOrder: 0 }, { id: "y", typeId: null, imagePath: "gifs/y.gif", imageUrl: null, alt: "", isActive: false, sortOrder: 1 });
    odd.curatedGifUrl = (g) => (g.imagePath ? `${STORAGE}/${g.imagePath}` : g.imageUrl);
    expect(await announcementGif(odd, "reminder")).toBeNull();
    // A store problem: no GIF, no error.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = setup(2).store;
    broken.getGifSettings = async () => {
      throw new Error("down");
    };
    expect(await announcementGif(broken, "recap")).toBeNull();
  });

  it("the GIF goes above the post's buttons, or at the end without any; posts without blocks are left alone", () => {
    const gif = { id: "g", url: `${STORAGE}/gifs/g.gif`, alt: "Party" };
    const message = { text: "Hi", blocks: [{ type: "section", text: { type: "mrkdwn", text: "Hi" } }, { type: "actions", elements: [{ type: "button", action_id: "x", text: { type: "plain_text", text: "Go" } }] }, { type: "context", elements: [{ type: "mrkdwn", text: "c" }] }] };
    expect(withAnnouncementGif(message, gif).blocks!.map((b) => b.type)).toEqual(["section", "image", "actions", "context"]);
    expect(withAnnouncementGif({ text: "Hi", blocks: [message.blocks[0]!] }, gif).blocks!.map((b) => b.type)).toEqual(["section", "image"]);
    expect(withAnnouncementGif({ text: "Hi" } as { text: string; blocks?: never[] }, gif)).toEqual({ text: "Hi" });
    expect(withAnnouncementGif(message, null)).toBe(message);
    assertValidBlocks(withAnnouncementGif(message, gif));
  });

  it("a timeout, an HTTP error or Slack's internal_error / fatal_error (it may have been posted) is passed on, never posted again", async () => {
    for (const failure of [new Error("network timeout"), new SlackApiError("chat.postMessage", "http_504"), new SlackApiError("chat.postMessage", "internal_error"), new SlackApiError("chat.postMessage", "fatal_error")]) {
      const slack = new FakeSlackClient();
      let tries = 0;
      slack.postMessage = async () => {
        tries += 1;
        throw failure;
      };
      await expect(postWithGif(slack, { channel: "C0KUDOS", text: "Hi", blocks: [] }, { id: "g", url: `${STORAGE}/gifs/g.gif`, alt: "x" }), failure.message).rejects.toBe(failure);
      expect(tries, failure.message).toBe(1);
    }
  });

  it("Slack refusing the GIF: the post goes out without it", async () => {
    const slack = new FakeSlackClient();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    slack.refusedImages.add(`${STORAGE}/gifs/g.gif`);
    await postWithGif(slack, { channel: "C0KUDOS", text: "Hi", blocks: [{ type: "section", text: { type: "mrkdwn", text: "Hi" } }] }, { id: "g", url: `${STORAGE}/gifs/g.gif`, alt: "x" });
    expect(slack.posted).toHaveLength(1);
    expect(gifIn(slack.posted[0]!)).toEqual([]);
  });
});

describe("on the bot's posts", () => {
  it("the weekly reminder: a GIF above Give kudos on the post, another one on the DMs (one for the run)", async () => {
    const d = setup(3);
    expect(await runKudosReminder(d, { now: THU, timeZone: TZ })).toMatchObject({ status: "posted" });
    const post = d.slack.posted.find((m) => m.channel === "C0KUDOS")!;
    expect(gifIn(post)).toHaveLength(1);
    const types = post.blocks!.map((b) => b.type);
    expect(types.indexOf("image")).toBe(types.indexOf("actions") - 1);
    const dms = d.slack.posted.filter((m) => m.channel.startsWith("U_"));
    expect(dms).toHaveLength(3);
    const dmGifs = new Set(dms.map((m) => gifIn(m)[0]));
    expect(dmGifs.size).toBe(1);
    // Never the one the post used just before.
    expect([...dmGifs][0]).not.toBe(gifIn(post)[0]);
  });

  it("switches off, or no GIFs in the pool: the posts exactly as before", async () => {
    const off = setup(3);
    await off.store.saveGifSettings({ announce: { reminder: false, reminder_dm: false } as never });
    await runKudosReminder(off, { now: THU, timeZone: TZ });
    const none = setup(0);
    await runKudosReminder(none, { now: THU, timeZone: TZ });
    for (const d of [off, none]) for (const m of d.slack.posted) expect(gifIn(m)).toEqual([]);
    expect(off.slack.posted.map((m) => m.blocks)).toEqual(none.slack.posted.map((m) => m.blocks));
  });

  it("the weekly recap and the celebrations post carry one too", async () => {
    const d = setup(2);
    await runWeeklyRecap(d, { now: new Date("2026-11-15T06:00:00Z"), timeZone: TZ, force: true });
    const bday: CelebrationDate = { personId: "ann", kind: "birthday", month: 12, day: 3, year: null };
    d.store.celebrations.push(bday);
    await runDailyCelebrations(d, { now: THU, timeZone: TZ, force: true });
    const channel = d.slack.posted.filter((m) => m.channel === "C0KUDOS");
    expect(channel).toHaveLength(2);
    for (const m of channel) expect(gifIn(m)).toHaveLength(1);
    // Two posts in a row, two different GIFs.
    expect(gifIn(channel[0]!)[0]).not.toBe(gifIn(channel[1]!)[0]);
  });
});

describe("challenge announcements", () => {
  it("a live challenge's post has a GIF above Submit a claim (its switch on); off: none", async () => {
    const { announceChallenge } = await import("@/lib/challenges/announce");
    for (const on of [true, false]) {
      const d = setup(2);
      if (!on) await d.store.saveGifSettings({ announce: { challenges: false } as never });
      const id = await d.store.saveChallenge(null, { title: "Steps", description: "", points: 0, evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: true, postCompletions: false });
      await d.store.setChallengeStatus(id, "live");
      expect(await announceChallenge(d, id)).toEqual({ posted: true, error: null });
      const post = d.slack.posted[0]!;
      expect(gifIn(post), String(on)).toHaveLength(on ? 1 : 0);
      if (on) expect(post.blocks!.findIndex((b) => b.type === "image")).toBe(post.blocks!.findIndex((b) => b.type === "actions") - 1);
    }
  });
});
