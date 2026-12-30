/**
 * Step 6: Admin > Analytics segments. A saved segment or picked groups filter every number: a
 * kudos counts when its giver OR any recipient is in the segment (with given / received splits),
 * participation is among the segment's people (people who left are out by default), awards,
 * challenges and points are theirs; unknown segments show everyone with a notice; range links keep
 * the segment; admins save and delete segments, members can't.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Person } from "@/lib/domain/types";
import { plainNumbers } from "../render";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getAdminDeps: async () => ({ store: ctx.store, slack: null }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
const { default: AnalyticsPage } = await import("@/app/admin/page");
const { deleteSegmentAction, saveSegmentAction } = await import("@/app/admin/segments-actions");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const person = (id: string, extra: Partial<Person> = {}): Person => ({ id, slackUserId: `U_${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false, ...extra });
const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
};
const page = async (params: Record<string, string | string[]>) => plainNumbers(renderToStaticMarkup(await AnalyticsPage({ searchParams: Promise.resolve({ range: "4w", ...params }) })));
const tile = (html: string, label: string) => new RegExp(`${label}</[^>]+>\\s*<[^>]+>([0-9,.%]+)<`).exec(html)?.[1];

let eng: string;
let ops: string;
let segment: string;

beforeEach(async () => {
  ctx.store = new MemoryStore({ people: [person("ann"), person("ben"), person("cy"), person("dee"), person("gone", { isActive: false }), person("owner", { email: OWNER.email })] });
  ctx.store.settings.pointsEnabled = false;
  ctx.user = OWNER;
  const now = Date.now();
  const k = (giverId: string, recipientIds: string[], minutesAgo = 60) =>
    ctx.store.kudos.push({ id: `k${ctx.store.kudos.length}`, giverId, recipientIds, templateId: null, message: "Thanks", source: "modal", contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date(now - minutesAgo * 60_000) });
  k("ann", ["cy"]); // given by the segment
  k("cy", ["ben", "dee"]); // received by the segment
  k("cy", ["dee"]); // neither
  k("ann", ["ben"]); // both
  k("dee", ["gone"]); // only someone who left
  eng = await ctx.store.saveGroup(null, { name: "Engineering", memberIds: ["ann"] });
  ops = await ctx.store.saveGroup(null, { name: "Ops", memberIds: ["ben"] });
  ctx.store.groups.find((g) => g.id === eng)!.memberIds.push("gone"); // left after joining
  segment = await ctx.store.saveSegment(null, { name: "Builders", groupIds: [eng, ops], includeInactive: false });
});

describe("Analytics filtered by a segment", () => {
  it("everyone: the totals as before, no splits", async () => {
    const html = await page({});
    expect(tile(html, "Kudos shared")).toBe("5");
    expect(html).not.toContain("Given by the segment");
    expect(html).toContain("Showing <strong>Everyone</strong>");
  });

  it("a saved segment: giver or any recipient in it, given / received splits, participation among its people", async () => {
    const html = await page({ segment });
    expect(tile(html, "Kudos shared")).toBe("3");
    expect(tile(html, "Given by the segment")).toBe("2");
    expect(tile(html, "Received by the segment")).toBe("2");
    expect(html).toContain("Showing <strong>Builders</strong> (2 people)");
    expect(tile(html, "Giving participation")).toBe("50%");
    // By person lists the segment's people only.
    expect(html).toMatch(/By person: Builders/);
    expect(html).not.toMatch(/<td>cy/);
  });

  it("people who left are out unless the segment includes them", async () => {
    await ctx.store.saveSegment(segment, { name: "Builders", groupIds: [eng, ops], includeInactive: true });
    const html = await page({ segment });
    expect(tile(html, "Kudos shared")).toBe("4");
    expect(html).toContain("(3 people)");
  });

  it("groups picked for this view (comma link or repeated checkboxes)", async () => {
    expect(tile(await page({ groups: eng }), "Kudos shared")).toBe("2");
    expect(tile(await page({ groups: [eng, ops] }), "Kudos shared")).toBe("3");
    expect(await page({ groups: `${eng},${ops}` })).toContain("Showing <strong>Engineering, Ops</strong>");
  });

  it("an unknown segment shows everyone and says so; range links keep the segment", async () => {
    const missing = await page({ segment: "nope-1234" });
    expect(missing).toContain("doesn&#x27;t exist anymore, so this shows everyone");
    expect(tile(missing, "Kudos shared")).toBe("5");
    const html = await page({ segment });
    expect(html).toContain(`href="/admin?range=3m&amp;segment=${segment}"`);
  });

  it("awards and challenge claims count for the segment's people", async () => {
    await ctx.store.setRole("ann", "admin");
    const award = await ctx.store.saveAward(null, { name: "Star", emoji: "", description: "", points: 0, budgetCount: null, period: "monthly", active: true });
    await ctx.store.giveAward({ awardId: award, giverId: "ann", recipientId: "cy", message: "Thanks", requestKey: "seg-award-key-1", timeZone: "Asia/Hebron" });
    await ctx.store.giveAward({ awardId: award, giverId: "ann", recipientId: "dee", message: "Thanks", requestKey: "seg-award-key-2", timeZone: "Asia/Hebron" });
    ctx.store.awardGrants.at(-1)!.giverId = "cy"; // a grant with nobody from the segment
    const c = await ctx.store.saveChallenge(null, { title: "Steps", description: "", evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 5, announce: false, postCompletions: false });
    await ctx.store.setChallengeStatus(c, "live");
    await ctx.store.submitChallengeClaim({ challengeId: c, personId: "ben", note: "", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: "seg-claim-key-1" });
    await ctx.store.submitChallengeClaim({ challengeId: c, personId: "dee", note: "", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: "seg-claim-key-2" });
    const html = await page({ segment });
    expect(tile(html, "Awards given")).toBe("1");
    expect(tile(html, "Claims waiting")).toBe("1");
    expect(tile(await page({}), "Claims waiting")).toBe("2");
  });

  it("points (with points on) count the segment's people", async () => {
    ctx.store.settings.pointsEnabled = true;
    const at = new Date(Date.now() - 3_600_000);
    ctx.store.ledger.push(
      { id: "l1", kind: "give", personId: "cy", amount: 10, giverId: "ann", kudosId: "k0", redemptionId: null, reason: null, createdBy: null, createdAt: at },
      { id: "l2", kind: "give", personId: "dee", amount: 7, giverId: "cy", kudosId: "k2", redemptionId: null, reason: null, createdBy: null, createdAt: at },
    );
    expect(tile(await page({ segment }), "Points given")).toBe("10");
    expect(tile(await page({}), "Points given")).toBe("17");
  });
});

describe("download report and recent exports", () => {
  it("the report form carries the page's range and segment; the last exports are listed without data", async () => {
    const html = await page({ segment });
    expect(html).toContain('action="/admin/export/report"');
    expect(html).toMatch(/name="range" value="4w"/);
    expect(html).toContain(`name="segment" value="${segment}"`);
    expect(html).not.toContain('value="ledger"'); // points are off in this setup
    expect(html).toContain('href="#report"');
    await ctx.store.logExport({ adminId: null, adminEmail: OWNER.email!, datasets: ["people", "surveys"], format: "xlsx", range: "3m", from: "2026-09-01", to: "2026-12-01", segmentId: segment, groupIds: [], rowCount: 42 });
    await ctx.store.logExport({ adminId: null, adminEmail: OWNER.email!, datasets: ["kudos"], format: "csv", range: "custom", from: "2026-01-01", to: "2026-01-31", segmentId: null, groupIds: [eng], rowCount: 7 });
    const listed = (await page({})).replace(/<!-- -->/g, "");
    expect(listed).toContain("Recent exports");
    expect(listed).toContain("People, Surveys");
    expect(listed).toContain("Last 3 months (2026-09-01 to 2026-12-01) · segment: Builders");
    expect(listed).toContain("2026-01-01 to 2026-01-31 · groups: Engineering");
  });
});

describe("segment editing", () => {
  it("admins add, edit and delete segments", async () => {
    expect(await saveSegmentAction(null, form({ name: "Ops only", groupIds: [ops] }))).toEqual({ ok: true, message: 'Segment "Ops only" added.' });
    const added = (await ctx.store.listSegments()).find((s) => s.name === "Ops only")!;
    expect(added).toMatchObject({ groupIds: [ops], includeInactive: false, createdBy: OWNER.email });
    expect(await saveSegmentAction(null, form({ segmentId: added.id, name: "Ops team", groupIds: [ops, eng], includeInactive: "on" }))).toEqual({ ok: true, message: "Segment saved." });
    expect((await ctx.store.listSegments()).find((s) => s.id === added.id)).toMatchObject({ name: "Ops team", includeInactive: true });
    expect(await saveSegmentAction(null, form({ name: "builders", groupIds: [ops] }))).toEqual({ ok: false, message: "There's already a segment called builders." });
    expect(await saveSegmentAction(null, form({ name: "Empty" }))).toEqual({ ok: false, message: "Pick at least one group." });
    expect(await deleteSegmentAction(null, form({ segmentId: added.id }))).toEqual({ ok: true, message: "Segment deleted." });
    expect((await ctx.store.listSegments()).map((s) => s.name)).toEqual(["Builders"]);
  });

  it("the page lists segments with their groups; members never get the page or the actions", async () => {
    const html = await page({});
    expect(html).toContain("Builders");
    expect(html).toContain("Engineering, Ops");
    ctx.user = { id: "u-ann", email: "ann@example.com", emailVerified: true, signInMethod: "slack" };
    await expect(page({})).rejects.toThrow(/REDIRECT:\/not-allowed/);
    await expect(saveSegmentAction(null, form({ name: "Mine", groupIds: [eng] }))).rejects.toThrow();
    await expect(deleteSegmentAction(null, form({ segmentId: segment }))).rejects.toThrow();
    expect(await ctx.store.listSegments()).toHaveLength(1);
  });
});
