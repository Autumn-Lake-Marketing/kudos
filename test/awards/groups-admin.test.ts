/**
 * Admin > People > Groups (step 3): the Team / Groups tabs, adding and editing a group (counted
 * teammates only), deleting one (refused while a challenge is aimed at it), and members refused.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, slack: null as unknown as FakeSlackClient }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: GroupsPage } = await import("@/app/admin/people/groups/page");
const { default: PeoplePage } = await import("@/app/admin/people/page");
const { saveGroupAction, deleteGroupAction } = await import("@/app/admin/people/groups/actions");

const DANIEL = "daniel.levi@example.com";
const MAYA = "maya.cohen@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
};

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  await giveRole(DANIEL, "admin");
  ctx.user = as(DANIEL);
});

describe("Admin > People > Groups", () => {
  it("People has Team and Groups tabs; the Groups tab lists groups with their members", async () => {
    expect(renderToStaticMarkup(await PeoplePage())).toMatch(/<nav class="tabs" aria-label="People">.*aria-current="page"[^>]*>Team<.*Groups/);
    await ctx.store.saveGroup(null, { name: "Walkers", memberIds: [person(MAYA).id] });
    const html = renderToStaticMarkup(await GroupsPage());
    expect(html).toMatch(/aria-current="page"[^>]*>Groups</);
    expect(html).toContain("Walkers");
    expect(html).toContain("1 person");
    expect(html).toContain("Maya Cohen");
  });

  it("an admin adds and edits a group; only active teammates can be picked", async () => {
    const maya = person(MAYA).id;
    expect(await saveGroupAction(null, form({ name: "Walkers", memberIds: [maya] }))).toEqual({ ok: true, message: "Added “Walkers” with 1 person." });
    const g = (await ctx.store.listGroups())[0]!;
    expect(g).toMatchObject({ name: "Walkers", memberIds: [maya], createdBy: DANIEL });
    ctx.store.people.find((p) => p.email === "noa.shapiro@example.com")!.isActive = false;
    expect(await saveGroupAction(null, form({ id: g.id, name: "Walkers", memberIds: [maya, person("noa.shapiro@example.com").id] }))).toMatchObject({ ok: false, message: expect.stringMatching(/isn't a teammate anymore/) });
    expect(await saveGroupAction(null, form({ id: g.id, name: "Morning walkers", memberIds: [] }))).toEqual({ ok: true, message: "Saved." });
    expect((await ctx.store.listGroups())[0]).toMatchObject({ name: "Morning walkers", memberIds: [] });
    expect(await saveGroupAction(null, form({ name: "morning WALKERS" }))).toEqual({ ok: false, message: "There's already a group called morning WALKERS." });
    expect(await saveGroupAction(null, form({ name: "  " }))).toMatchObject({ ok: false });
  });

  it("a group a challenge uses can't be deleted (the page says so); an unused one can", async () => {
    const g = await ctx.store.saveGroup(null, { name: "Walkers", memberIds: [] });
    await ctx.store.saveChallenge(null, { title: "Steps", description: "", evidence: "none", evidencePrompt: "", audience: "groups", groupIds: [g], startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: false, postCompletions: false });
    expect(renderToStaticMarkup(await GroupsPage())).toContain("used by Steps");
    expect(await deleteGroupAction(null, form({ id: g }))).toEqual({ ok: false, message: "The challenge \"Steps\" is aimed at this group, so it can't be deleted." });
    const other = await ctx.store.saveGroup(null, { name: "Unused" });
    expect(await deleteGroupAction(null, form({ id: other }))).toEqual({ ok: true, message: "Deleted." });
    // Once its only challenge is archived, the group can go.
    const [steps] = await ctx.store.listChallenges();
    await ctx.store.setChallengeStatus(steps!.id, "archived");
    expect(renderToStaticMarkup(await GroupsPage())).toContain("Delete group");
    expect(await deleteGroupAction(null, form({ id: g }))).toEqual({ ok: true, message: "Deleted." });
  });

  it("members can't see the page or change groups", async () => {
    ctx.user = as("noa.shapiro@example.com");
    await expect(GroupsPage()).rejects.toThrow(/REDIRECT:\/not-allowed/);
    await expect(saveGroupAction(null, form({ name: "Mine" }))).rejects.toThrow(/Admin access required/);
    await expect(deleteGroupAction(null, form({ id: "x" }))).rejects.toThrow(/Admin access required/);
    expect(await ctx.store.listGroups()).toEqual([]);
  });
});
