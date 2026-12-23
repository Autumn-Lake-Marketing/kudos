/**
 * Admin > Recognition > Spot awards (step 4): the sidebar items, the list with this period's budget
 * ("3 of 4 left this quarter"), the history, and the editor, Reset budget and Archive for super
 * admins and owners only (regular admins see the list and history; the actions refuse them, and the
 * database checks again). Points off: no points field or points words.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { adminNav, memberNav } from "@/lib/nav/sidebar";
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

const { default: AwardsPage } = await import("@/app/admin/recognition/awards/page");
const { default: NewAwardPage } = await import("@/app/admin/recognition/awards/new/page");
const { default: AwardPage } = await import("@/app/admin/recognition/awards/[id]/page");
const { saveAwardAction, setAwardStateAction } = await import("@/app/admin/recognition/awards/actions");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const DANIEL = "daniel.levi@example.com"; // admin
const MAYA = "maya.cohen@example.com"; // super admin
const NOA = "noa.shapiro@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
};
const awardForm = (extra: Record<string, string | string[]> = {}) => form({ name: "Culture Champion", emoji: ":star:", description: "For living our culture", points: "50", budgetCount: "4", period: "quarterly", active: "on", ...extra });
const page = (id: string) => AwardPage({ params: Promise.resolve({ id }) });

async function create(fields: FormData): Promise<string> {
  try {
    const result = await saveAwardAction(null, fields);
    throw new Error(`no redirect: ${JSON.stringify(result)}`);
  } catch (error) {
    const m = /^REDIRECT:\/admin\/recognition\/awards\/(.+)\?saved=1$/.exec((error as Error).message);
    if (!m) throw error;
    return m[1]!;
  }
}

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  await giveRole(DANIEL, "admin");
  await giveRole(MAYA, "super_admin");
  ctx.user = as(MAYA);
});

describe("the sidebar", () => {
  it("every admin gets Recognition → Spot awards and Challenges (Challenge claims folded under Challenges, QR inbox under QR codes since the admin layout build); members never", () => {
    for (const access of ["admin", "super_admin", "owner"] as const) {
      const recognition = adminNav(access).find((g) => g.label === "Recognition")!;
      expect(recognition.items.map((i) => i.label)).toEqual(["Kudos types", "Spot awards", "Challenges", "Surveys", "Celebrations", "Special dates", "QR codes", "Coach drafts"]);
      // The folded pages stay reachable and light their parent.
      expect(recognition.items.find((i) => i.label === "Challenges")!.also).toEqual(["/admin/recognition/claims"]);
      expect(recognition.items.find((i) => i.label === "QR codes")!.also).toEqual(["/admin/recognition/qr-inbox"]);
    }
    expect(adminNav(null)).toEqual([]);
    expect(memberNav({ pointsEnabled: true }).map((i) => i.label)).not.toContain("Spot awards");
  });
});

describe("Admin > Recognition > Spot awards", () => {
  it("a super admin adds an award with givers; the list shows its budget this period and the points", async () => {
    const giver = person(NOA).id;
    const id = await create(awardForm({ giverIds: [giver] }));
    expect(await ctx.store.getAward(id)).toMatchObject({ name: "Culture Champion", emoji: ":star:", points: 50, budgetCount: 4, period: "quarterly", active: true, giverIds: [giver], createdBy: MAYA });
    await ctx.store.giveAward({ awardId: id, giverId: giver, recipientId: person(DANIEL).id, message: "Great onboarding guide", requestKey: "admin-key-0001", timeZone: "Asia/Hebron" });
    const list = await html(AwardsPage());
    expect(list).toContain("Culture Champion");
    expect(list).toContain("3 of 4 left this quarter");
    expect(list).toContain("50 points");
    expect(list).toContain("Admins + 1");
    expect(list).toContain("Great onboarding guide");
    expect(list).toContain("New award");
    const detail = await html(page(id));
    expect(detail).toContain("3 of 4 left this quarter");
    expect(detail).toContain("<td>1 of 4</td>");
    expect(detail).toContain("Noa Shapiro");
    expect(detail).toContain("Save award");
    expect(detail).toContain("Archive award");
    expect(detail).not.toContain("Reset budget");
  });

  it("regular admins see the list and history, but no New award, editor or archive; the actions refuse them", async () => {
    const id = await ctx.store.saveAward(null, { name: "Rocket", emoji: "", description: "", points: 10, budgetCount: null, period: "manual", active: true });
    ctx.user = as(DANIEL);
    const list = await html(AwardsPage());
    expect(list).toContain("Rocket");
    expect(list).not.toContain("New award");
    expect(list).toContain("No limit");
    const detail = await html(page(id));
    expect(detail).not.toContain("Save award");
    expect(detail).not.toContain("Archive award");
    expect(detail).not.toContain("Reset budget");
    await expect(NewAwardPage()).rejects.toThrow("REDIRECT:/admin/recognition/awards");
    await expect(saveAwardAction(null, awardForm())).rejects.toThrow(/not_super_admin/);
    await expect(setAwardStateAction(null, form({ id, action: "archive" }))).rejects.toThrow(/not_super_admin/);
    ctx.user = as(NOA);
    await expect(AwardsPage()).rejects.toThrow("REDIRECT:/not-allowed");
  });

  it("owners edit, reset a manual budget and archive", async () => {
    ctx.user = OWNER;
    const id = await create(awardForm({ name: "Rocket", period: "manual", budgetCount: "1" }));
    expect(await html(page(id))).toContain("Reset budget");
    expect(await saveAwardAction(null, awardForm({ id, name: "Rocket ship", period: "manual", budgetCount: "", points: "0" }))).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getAward(id)).toMatchObject({ name: "Rocket ship", budgetCount: null, points: 0 });
    expect(await setAwardStateAction(null, form({ id, action: "reset_budget" }))).toEqual({ ok: true, message: "Budget reset. It counts from now." });
    expect(await setAwardStateAction(null, form({ id, action: "archive" }))).toMatchObject({ ok: true, message: expect.stringMatching(/^Archived/) });
    expect(await html(AwardsPage())).toContain("Archived awards (1)");
    expect(await html(page(id))).not.toContain("Save award");
  });

  it("checks the form: limits, names, people who left", async () => {
    expect(await saveAwardAction(null, awardForm({ points: "100001" }))).toMatchObject({ ok: false, message: expect.stringMatching(/0 to 100,000/) });
    expect(await saveAwardAction(null, awardForm({ budgetCount: "0" }))).toMatchObject({ ok: false, message: expect.stringMatching(/1 to 1,000/) });
    expect(await saveAwardAction(null, awardForm({ period: "weekly" }))).toMatchObject({ ok: false });
    ctx.store.people.find((p) => p.email === NOA)!.isActive = false;
    expect(await saveAwardAction(null, awardForm({ giverIds: [person(NOA).id] }))).toMatchObject({ ok: false, message: expect.stringMatching(/isn't a teammate anymore/) });
    await create(awardForm());
    expect(await saveAwardAction(null, awardForm({ name: "culture champion" }))).toEqual({ ok: false, message: "There's already an award called culture champion." });
  });

  it("points off: no points field or points words; the saved points are kept", async () => {
    const id = await create(awardForm({ points: "75" }));
    ctx.store.settings.pointsEnabled = false;
    const detail = await html(page(id));
    expect(detail).not.toMatch(/name="points"/);
    expect(detail).not.toMatch(/\bpoints\b/i);
    expect(await html(AwardsPage())).not.toMatch(/\bpoints\b/i);
    expect(await saveAwardAction(null, awardForm({ id, name: "Culture hero" }))).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getAward(id)).toMatchObject({ name: "Culture hero", points: 75 });
  });
});
