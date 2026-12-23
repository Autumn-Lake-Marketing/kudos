/**
 * Giving a spot award on the site (step 5): `/awards/give` for givers and admins (what's left this
 * period; a notice for anyone else), the action (the giver from the sign-in, never the form; once
 * per form key; refusals), the announcement after the response, and awards on Feedback and in the
 * Home feed.
 */
import { randomUUID } from "node:crypto";
import { renderHtml } from "../render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { mergeFeed } from "@/lib/home/feed";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, slack: null as unknown as FakeSlackClient, deferred: [] as (() => Promise<void>)[] }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void ctx.deferred.push(task) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: GiveAwardPage } = await import("@/app/awards/give/page");
const { giveAwardAction } = await import("@/app/awards/give/actions");
const { default: FeedbackPage } = await import("@/app/feedback/page");
const { default: HomePage } = await import("@/app/page");

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const OMAR = "omar.haddad@example.com";
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const html = async (page: Promise<React.ReactNode>) => await renderHtml(page);
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};
let awardId: string;

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  for (const p of ctx.store.people) p.slackUserId = `U${p.id.slice(-4)}`;
  awardId = await ctx.store.saveAward(null, { name: "Culture Champion", emoji: ":star:", description: "For living our culture", points: 40, budgetCount: 3, period: "quarterly", active: true, giverIds: [person(NOA).id] });
  ctx.user = as(NOA);
});

describe("/awards/give", () => {
  it("a delegated giver sees what's left this period and the form; anyone else gets a notice", async () => {
    const page = await html(GiveAwardPage());
    expect(page).toContain("Culture Champion");
    expect(page).toContain("3 of 3 left this quarter · 40 points each");
    expect(page).toContain("Give award");
    expect(page).not.toContain(`value="${person(NOA).id}"`); // not themselves
    ctx.user = as(OMAR);
    expect(await html(GiveAwardPage())).toContain("You can&#x27;t give any awards right now");
  });

  it("gives it: the giver is the signed-in teammate; once per form key; announced after the response", async () => {
    const key = randomUUID();
    const fields = { requestKey: key, awardId, recipientId: person(MAYA).id, message: "Ran the best offsite" };
    expect(await giveAwardAction(null, form(fields))).toEqual({ ok: true, message: "Given! It's posted in the kudos channel, and they'll get a DM. 2 left this period." });
    expect(await giveAwardAction(null, form(fields))).toEqual({ ok: true, message: "That award was already given, so nothing changed." });
    const grants = await ctx.store.listAwardGrants();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ giverId: person(NOA).id, recipientId: person(MAYA).id, points: 40 });
    expect(ctx.deferred).toHaveLength(1);
    await ctx.deferred[0]!();
    expect(ctx.slack.posted.map((p) => p.channel)).toEqual(["C0KUDOS", person(MAYA).slackUserId]);
  });

  it("refuses: not a giver, yourself, an empty message, a stale form", async () => {
    ctx.user = as(OMAR);
    expect(await giveAwardAction(null, form({ requestKey: randomUUID(), awardId, recipientId: person(MAYA).id, message: "Hi" }))).toEqual({
      ok: false,
      message: "You can't give the Culture Champion award. Ask a Kudos admin to add you as a giver.",
    });
    ctx.user = as(NOA);
    expect(await giveAwardAction(null, form({ requestKey: randomUUID(), awardId, recipientId: person(NOA).id, message: "Me" }))).toMatchObject({ ok: false, message: expect.stringMatching(/yourself/) });
    expect(await giveAwardAction(null, form({ requestKey: randomUUID(), awardId, recipientId: person(MAYA).id, message: " " }))).toMatchObject({ ok: false, message: expect.stringMatching(/Say why/) });
    expect(await giveAwardAction(null, form({ requestKey: "short", awardId, recipientId: person(MAYA).id, message: "Hi" }))).toMatchObject({ ok: false, message: expect.stringMatching(/out of date/) });
    expect(await ctx.store.listAwardGrants()).toEqual([]);
    ctx.user = null;
    expect(await giveAwardAction(null, form({ requestKey: randomUUID(), awardId, recipientId: person(MAYA).id, message: "Hi" }))).toMatchObject({ ok: false, message: expect.stringMatching(/sign in/) });
  });
});

describe("awards on Feedback and Home", () => {
  it("the recipient sees it on Feedback; everyone sees it in the Home feed; givers get the Give an award button; no points words", async () => {
    await ctx.store.giveAward({ awardId, giverId: person(NOA).id, recipientId: person(MAYA).id, message: "Ran the best offsite", requestKey: "web-key-00001", timeZone: "Asia/Hebron" });
    ctx.user = as(MAYA);
    const feedback = await html(FeedbackPage());
    expect(feedback).toContain("Awards you received");
    expect(feedback).toContain("Ran the best offsite");
    expect(feedback).toContain("⭐");
    expect(feedback).not.toContain('href="/awards/give"');
    const home = await html(HomePage());
    expect(home).toMatch(/Maya<\/strong> <span class="muted">received the<\/span> <strong>Culture Champion<\/strong>/);
    expect(home).not.toContain('href="/awards/give"');
    ctx.user = as(NOA);
    expect(await html(HomePage())).toContain('href="/awards/give"');
    expect(await html(FeedbackPage())).toContain('href="/awards/give"');
  });

  it("mergeFeed(): kudos and awards newest first, stable on ties", () => {
    const at = (iso: string) => new Date(iso);
    const merged = mergeFeed([{ id: "k1", createdAt: at("2026-12-01T10:00:00Z") }, { id: "k2", createdAt: at("2026-12-03T10:00:00Z") }], [{ id: "a1", createdAt: at("2026-12-02T10:00:00Z") }, { id: "a2", createdAt: at("2026-12-03T10:00:00Z") }]);
    expect(merged.map((e) => `${e.kind}:${e.item.id}`)).toEqual(["kudos:k2", "award:a2", "award:a1", "kudos:k1"]);
  });
});
