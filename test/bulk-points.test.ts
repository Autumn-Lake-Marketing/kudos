import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { bulkPreview, bulkResultMessage, parseBulkAmount } from "@/lib/points/bulk";
import { balanceOf } from "@/lib/points/math";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: new FakeSlackClient() }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { bulkAdjustPointsAction } = await import("@/app/admin/points-actions");
const { default: PointsAdminPage } = await import("@/app/admin/points/page");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MEMBER: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };

const active = () => ctx.store.people.filter((p) => p.isActive && !p.isBot);
const available = (id: string) => balanceOf(ctx.store.ledger, id).available;
/** The form as the page sends it: every render carries its own one-time key. */
const form = (personIds: string[], amount: string, reason = "Launch week thank-you", requestKey: string = randomUUID()) => {
  const fd = new FormData();
  for (const id of personIds) fd.append("personId", id);
  fd.set("amount", amount);
  fd.set("reason", reason);
  fd.set("requestKey", requestKey);
  return fd;
};
const page = async (tab?: string) => renderToStaticMarkup(await PointsAdminPage({ searchParams: Promise.resolve(tab ? { tab } : {}) }));

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.user = ADMIN;
});

describe("bulk points words (pure)", () => {
  it("parses + and − whole numbers, never 0", () => {
    expect(parseBulkAmount("+25")).toBe(25);
    expect(parseBulkAmount(" -10 ")).toBe(-10);
    for (const bad of ["0", "", "1.5", "abc", "12345678", "--3"]) expect(parseBulkAmount(bad)).toBeNull();
  });

  it("previews the total and reports the result in plain words", () => {
    expect(bulkPreview(25, 6)).toBe("Add 25 points to each of 6 people: 150 points in all.");
    expect(bulkPreview(-10, 1)).toBe("Take 10 points from 1 person: 10 points in all.");
    expect(bulkResultMessage(25, 6)).toBe("Added 25 points to 6 people.");
    expect(bulkResultMessage(-1, 1)).toBe("Removed 1 point from 1 person.");
  });
});

describe("bulkAdjustPointsAction", () => {
  it("adds the same points to everyone picked, one adjust entry each", async () => {
    const six = active().slice(0, 6);
    const before = six.map((p) => available(p.id));
    expect(await bulkAdjustPointsAction(null, form(six.map((p) => p.id), "+25"))).toEqual({ ok: true, message: "Added 25 points to 6 people." });
    six.forEach((p, i) => expect(available(p.id)).toBe(before[i]! + 25));
    const entries = ctx.store.ledger.filter((e) => e.kind === "adjust" && e.reason === "Launch week thank-you");
    expect(entries).toHaveLength(6);
    for (const e of entries) expect(e).toMatchObject({ amount: 25, createdBy: ADMIN.email });
  });

  it("is all or nothing: one balance that would go below zero blocks everyone, and says who", async () => {
    const [rich, poor] = active();
    await ctx.store.adjustPoints({ personId: rich!.id, amount: 500, reason: "test credit", actor: ADMIN.email! });
    const poorHas = available(poor!.id);
    const take = poorHas + 1;
    const count = ctx.store.ledger.length;
    const result = await bulkAdjustPointsAction(null, form([rich!.id, poor!.id], `-${take}`));
    expect(result).toMatchObject({ ok: false });
    expect(result!.message).toBe(`Nothing was changed: That would take these balances below zero: ${poor!.displayName} (${poorHas} available).`);
    expect(ctx.store.ledger.length).toBe(count);
  });

  it("checks the amount, the reason and the people before writing", async () => {
    const id = active()[0]!.id;
    const count = ctx.store.ledger.length;
    expect(await bulkAdjustPointsAction(null, form([], "10"))).toEqual({ ok: false, message: "Pick at least one person." });
    expect(await bulkAdjustPointsAction(null, form([id], "0"))).toMatchObject({ ok: false, message: expect.stringMatching(/whole number/) });
    expect(await bulkAdjustPointsAction(null, form([id], "2.5"))).toMatchObject({ ok: false, message: expect.stringMatching(/whole number/) });
    expect(await bulkAdjustPointsAction(null, form([id], "10", "no"))).toMatchObject({ ok: false, message: expect.stringMatching(/reason/) });
    expect(await bulkAdjustPointsAction(null, form([id, "nobody"], "10"))).toEqual({ ok: false, message: "Nothing was changed: Unknown person." });
    expect(ctx.store.ledger.length).toBe(count);
    // The same person twice counts once.
    expect(await bulkAdjustPointsAction(null, form([id, id], "10"))).toEqual({ ok: true, message: "Added 10 points to 1 person." });
  });

  it("is admins only", async () => {
    ctx.user = MEMBER;
    await expect(bulkAdjustPointsAction(null, form([active()[0]!.id], "1000"))).rejects.toThrow();
  });
});

describe("Admin > Points page", () => {
  it("opens on Balances, with plain section tabs and one line of help", async () => {
    const html = await page();
    expect(html).toMatch(/class="chip selected" aria-current="page"[^>]*>Balances</);
    expect(html).toContain('href="/admin/points?tab=give"');
    expect(html).toContain('href="/admin/points?tab=who"');
    expect(html).toContain("What everyone has, and the latest points activity.");
    expect(html).toMatch(/<div id="balances" class="tab-panel">/);
    expect(html).toMatch(/<div id="give" class="tab-panel" hidden="">/);
  });

  it("Give points has the bulk form (everyone listed, search, select all, review) and the one-person form", async () => {
    const html = await page("give");
    expect(html).toMatch(/<div id="give" class="tab-panel">/);
    expect(html).toMatch(/<div id="balances" class="tab-panel" hidden="">/);
    expect(html).toContain("Many people at once");
    expect(html).toContain('type="search"');
    expect(html).toContain("Select everyone");
    expect(html).toContain(">Review</button>");
    expect((html.match(/type="checkbox" name="personId" value=/g) ?? []).length).toBe(active().length);
    expect(html).toContain("One person");
    expect(html).toContain(">Record adjustment</button>");
  });

  it("Who can give keeps the per-person giving rows", async () => {
    const html = await page("who");
    expect(html).toMatch(/<div id="who" class="tab-panel">/);
    expect(html).toContain("Who can give points");
    expect(html).toContain('name="canGive"');
  });
});

describe("F12: one Admin > Points form, one set of entries", () => {
  const adjusts = () => ctx.store.ledger.filter((e) => e.kind === "adjust").length;

  it("bulk: the same form sent twice gives the points once", async () => {
    const two = active().slice(0, 2).map((p) => p.id);
    const before = adjusts();
    const key = randomUUID();
    expect(await bulkAdjustPointsAction(null, form(two, "+25", "Launch week thank-you", key))).toEqual({ ok: true, message: "Added 25 points to 2 people." });
    expect(await bulkAdjustPointsAction(null, form(two, "+25", "Launch week thank-you", key))).toEqual({
      ok: true,
      message: "Already recorded: this form was sent before, so nothing changed.",
    });
    expect(adjusts()).toBe(before + 2);
    // A new form (new key) is a new adjustment.
    await bulkAdjustPointsAction(null, form(two, "+25"));
    expect(adjusts()).toBe(before + 4);
  });

  it("single: the same form sent twice adjusts once", async () => {
    const { adjustPointsAction } = await import("@/app/admin/points-actions");
    const person = active()[0]!;
    const before = adjusts();
    const fd = () => {
      const f = new FormData();
      f.set("personId", person.id);
      f.set("amount", "+40");
      f.set("reason", "Prize never arrived");
      f.set("requestKey", "aaaaaaaa-bbbb-4ccc-8ddd-000000000001");
      return f;
    };
    expect(await adjustPointsAction(null, fd())).toEqual({ ok: true, message: "Added 40 points." });
    expect((await adjustPointsAction(null, fd()))?.message).toMatch(/^Already recorded/);
    expect(adjusts()).toBe(before + 1);
  });

  it("a form without its one-time key (an old page) is refused before anything is written", async () => {
    const { adjustPointsAction } = await import("@/app/admin/points-actions");
    const before = adjusts();
    const f = form([active()[0]!.id], "+25");
    f.delete("requestKey");
    expect(await bulkAdjustPointsAction(null, f)).toEqual({ ok: false, message: "This form is out of date. Reload the page and try again." });
    f.set("amount", "25");
    expect(await adjustPointsAction(null, f)).toMatchObject({ ok: false, message: expect.stringMatching(/out of date/) });
    expect(adjusts()).toBe(before);
  });

  it("the page renders a fresh key into both forms", async () => {
    const html = await page("give");
    const keys = [...html.matchAll(/name="requestKey" value="([^"]+)"/g)].map((m) => m[1]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(html !== (await page("give"))).toBe(true);
  });
});
