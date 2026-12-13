/**
 * Step 3: a teammate's own celebrations. /me/celebrations shows only their own birthday (month and
 * day, never a year) and their two switches; the actions take who it is from the sign-in, never the
 * form; the App Home has the same switches (Block Kit guarded) and a link to set the birthday.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { celebrationsFor, parseBirthdayForm, sessionCelebrations } from "@/lib/celebrations/member";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { handleEvent, handleInteraction } from "@/lib/slack/handlers";
import { CELEBRATION_ANNIVERSARY_ACTION_ID, CELEBRATION_BIRTHDAY_ACTION_ID } from "@/lib/slack/ids";
import { setup } from "../slack/fixtures";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", async () => {
  const member = await import("@/lib/celebrations/member");
  return {
    getUserStore: async () => ctx.store,
    getPointsWriter: async () => ctx.store,
    ownCelebrations: async (personId: string) => member.celebrationsFor(ctx.store, personId),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { default: MyCelebrationsPage } = await import("@/app/me/celebrations/page");
const { clearMyBirthdayAction, saveMyBirthdayAction, saveMyCelebrationPrefsAction } = await import("@/app/me/celebrations/actions");

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  ctx.store.celebrations = [];
  ctx.user = as(MAYA);
});

describe("/me/celebrations", () => {
  it("shows only their own birthday (no year anywhere) and their switches", async () => {
    await ctx.store.setCelebration({ personId: person(NOA).id, kind: "birthday", month: 7, day: 2, year: null });
    await ctx.store.setCelebration({ personId: person(MAYA).id, kind: "birthday", month: 3, day: 14, year: null });
    await ctx.store.setCelebration({ personId: person(MAYA).id, kind: "work_anniversary", month: 6, day: 1, year: 2017 });
    const html = renderToStaticMarkup(await MyCelebrationsPage());
    expect(html).toContain("March 14");
    expect(html).not.toContain("July 2");
    expect(html).not.toContain("2017");
    expect(html).not.toMatch(/name="year"/);
    expect(html).toContain("Post my birthday in Slack");
    expect(html).toContain("Your work start date is set by a Kudos admin.");
  });

  it("someone not in the directory gets a notice and no form", async () => {
    ctx.user = as("stranger@example.com");
    const html = renderToStaticMarkup(await MyCelebrationsPage());
    expect(html).toContain("couldn&#x27;t match your sign-in");
    expect(html).not.toContain("Save birthday");
  });
});

describe("the member actions", () => {
  it("save, change and clear their own birthday; a person id in the form is ignored", async () => {
    expect(await saveMyBirthdayAction(null, form({ month: "2", day: "29", personId: person(NOA).id }))).toEqual({ ok: true, message: "Saved: February 29." });
    expect(await ctx.store.listCelebrations()).toEqual([{ personId: person(MAYA).id, kind: "birthday", month: 2, day: 29, year: null }]);
    await saveMyBirthdayAction(null, form({ month: "3", day: "14" }));
    expect((await ctx.store.listCelebrations())[0]).toMatchObject({ month: 3, day: 14, year: null });
    expect(await clearMyBirthdayAction(null)).toEqual({ ok: true, message: "Your birthday was removed." });
    expect(await ctx.store.listCelebrations()).toEqual([]);
  });

  it("refuses days that don't exist, a year, and anyone not signed in or not a teammate", async () => {
    expect(await saveMyBirthdayAction(null, form({ month: "2", day: "30" }))).toEqual({ ok: false, message: "Pick a day that exists in that month." });
    expect(await saveMyBirthdayAction(null, form({ month: "1990", day: "3" }))).toEqual({ ok: false, message: "Pick a month." });
    expect(await saveMyBirthdayAction(null, form({ month: "13", day: "1" }))).toEqual({ ok: false, message: "Pick a month." });
    ctx.user = null;
    expect(await saveMyBirthdayAction(null, form({ month: "3", day: "14" }))).toMatchObject({ ok: false, message: "Please sign in first." });
    ctx.user = as(NOA);
    person(NOA).isGuest = true;
    expect(await saveMyBirthdayAction(null, form({ month: "3", day: "14" }))).toMatchObject({ ok: false });
    expect(await ctx.store.listCelebrations()).toEqual([]);
  });

  it("the two switches save for the signed-in teammate only", async () => {
    expect(await saveMyCelebrationPrefsAction(null, form({ anniversaryPost: "on" }))).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getCelebrationPrefs(person(MAYA).id)).toEqual({ personId: person(MAYA).id, birthdayPost: false, anniversaryPost: true });
    expect(await ctx.store.getCelebrationPrefs(person(NOA).id)).toMatchObject({ birthdayPost: true, anniversaryPost: true });
    await saveMyCelebrationPrefsAction(null, form({ birthdayPost: "on", anniversaryPost: "on" }));
    expect(await ctx.store.getCelebrationPrefs(person(MAYA).id)).toMatchObject({ birthdayPost: true, anniversaryPost: true });
  });
});

describe("own celebrations helpers", () => {
  it("the server-matched path checks the same things as the session functions", async () => {
    const maya = person(MAYA).id;
    const own = celebrationsFor(ctx.store, maya);
    await own.setBirthday(2, 29);
    await expect(own.setBirthday(4, 31)).rejects.toThrow("Pick a day that exists in that month");
    expect(await own.read()).toEqual({ birthday: { month: 2, day: 29 }, hasStartDate: false, birthdayPost: true, anniversaryPost: true });
    person(MAYA).isActive = false;
    expect(await own.read()).toBeNull();
    await expect(own.setBirthday(1, 1)).rejects.toThrow(/Only active teammates/);
  });

  it("the session path uses the store's own session person", async () => {
    ctx.store.sessionPersonId = person(NOA).id;
    const own = sessionCelebrations(ctx.store);
    await own.setBirthday(12, 25);
    await own.setPrefs({ birthdayPost: false });
    expect(await own.read()).toEqual({ birthday: { month: 12, day: 25 }, hasStartDate: false, birthdayPost: false, anniversaryPost: true });
    expect((await ctx.store.listCelebrations())[0]!.personId).toBe(person(NOA).id);
  });

  it("reads the month and day from the form", () => {
    expect(parseBirthdayForm("2", "29")).toEqual({ ok: true, month: 2, day: 29 });
    expect(parseBirthdayForm("02", "09")).toEqual({ ok: true, month: 2, day: 9 });
    expect(parseBirthdayForm("", "9")).toMatchObject({ ok: false });
    expect(parseBirthdayForm("2", "x")).toMatchObject({ ok: false });
  });
});

describe("the App Home Celebrations section", () => {
  let slackCtx: ReturnType<typeof setup>;
  type Home = { blocks: { type: string; block_id?: string; text?: { text: string }; elements?: { action_id?: string; value?: string; text?: { text: string } }[]; accessory?: { url?: string; text?: { text: string } } }[] };
  const lastHome = () => slackCtx.slack.publishedHomes.at(-1)!.view as unknown as Home;
  const opened = (userId: string) => handleEvent(slackCtx.deps, { type: "event_callback", event_id: `Ev${Math.random().toString(36).slice(2)}`, event: { type: "app_home_opened", user: userId, tab: "home" } });
  const click = (userId: string, action_id: string, value?: string) =>
    handleInteraction(slackCtx.deps, { type: "block_actions", user: { id: userId }, trigger_id: "t", view: { type: "home" }, actions: [{ action_id, ...(value === undefined ? {} : { value }) }] } as never);

  beforeEach(async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
    slackCtx = setup();
    for (const [id, email, extra] of [
      ["U0ALICE", "alice.adams@example.com", {}],
      ["U0GUEST", "guest.home@example.com", { isGuest: true }],
    ] as const) {
      await slackCtx.store.upsertPersonFromSlack({ slackUserId: id, email, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...extra });
    }
  });
  afterEach(() => vi.unstubAllEnvs());

  it("shows their switches and a link to add the birthday on the site (never the date)", async () => {
    const alice = slackCtx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
    await opened("U0ALICE");
    await slackCtx.flush();
    let home = lastHome();
    const section = home.blocks.find((b) => b.text?.text.startsWith("*Celebrations*"))!;
    expect(section.text!.text).toContain("Birthday post: *on* (add your birthday on the site first)");
    expect(section.accessory).toMatchObject({ url: "https://kudos-staging.example.com/me/celebrations", text: { text: "Add my birthday" } });
    const buttons = home.blocks.find((b) => b.block_id === "home_celebrations")!.elements!;
    expect(buttons.map((b) => [b.action_id, b.value])).toEqual([
      [CELEBRATION_BIRTHDAY_ACTION_ID, "off"],
      [CELEBRATION_ANNIVERSARY_ACTION_ID, "off"],
    ]);
    await slackCtx.store.setCelebration({ personId: alice.id, kind: "birthday", month: 3, day: 14, year: null });
    await opened("U0ALICE");
    await slackCtx.flush();
    home = lastHome();
    expect(JSON.stringify(home)).toContain("Change my birthday");
    expect(JSON.stringify(home)).not.toMatch(/March 14|03-14/);
  });

  it("a switch saves for whoever clicked, after the ack, and redraws their home", async () => {
    const alice = slackCtx.store.people.find((p) => p.slackUserId === "U0ALICE")!;
    const res = await click("U0ALICE", CELEBRATION_BIRTHDAY_ACTION_ID, "off");
    expect(res.status).toBe(200);
    await slackCtx.flush();
    expect(await slackCtx.store.getCelebrationPrefs(alice.id)).toMatchObject({ birthdayPost: false, anniversaryPost: true });
    expect(JSON.stringify(lastHome())).toContain("Birthday post: *off*");
    expect(lastHome().blocks.find((b) => b.block_id === "home_celebrations")!.elements![0]).toMatchObject({ value: "on", text: { text: "Post my birthday" } });
    await click("U0ALICE", CELEBRATION_ANNIVERSARY_ACTION_ID, "off");
    await click("U0ALICE", CELEBRATION_BIRTHDAY_ACTION_ID, "on");
    await slackCtx.flush();
    expect(await slackCtx.store.getCelebrationPrefs(alice.id)).toMatchObject({ birthdayPost: true, anniversaryPost: false });
  });

  it("no Celebrations section while celebrations are turned off", async () => {
    slackCtx.store.settings.celebrationsEnabled = false;
    await opened("U0ALICE");
    await slackCtx.flush();
    expect(JSON.stringify(lastHome())).not.toContain("*Celebrations*");
    expect(lastHome().blocks.find((b) => b.block_id === "home_celebrations")).toBeUndefined();
  });

  it("guests and odd values change nothing", async () => {
    await click("U0GUEST", CELEBRATION_BIRTHDAY_ACTION_ID, "off");
    await click("U0ALICE", CELEBRATION_BIRTHDAY_ACTION_ID, "maybe");
    await click("U0ALICE", CELEBRATION_BIRTHDAY_ACTION_ID);
    await slackCtx.flush();
    expect(await slackCtx.store.listCelebrationPrefs()).toEqual([]);
  });
});
