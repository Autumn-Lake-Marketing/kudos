import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError, PRIZE_ORDER_CHANGED_TEXT } from "@/lib/data/store";
import { parsePrizeForm } from "@/lib/points/prize-form";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { redeemablePrizes, redeemModal } from "@/lib/slack/redeem";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
  getUserStore: async () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { reorderPrizesAction, duplicatePrizeAction } = await import("@/app/admin/points-actions");
const { default: ShopPage } = await import("@/app/prizes/page");
const { default: AdminPrizesPage } = await import("@/app/admin/prizes/page");
const { default: EditPrizePage } = await import("@/app/admin/prizes/[id]/page");
const { default: NewPrizePage } = await import("@/app/admin/prizes/new/page");

const OWNER: SessionUser = { id: "u-owner", email: ADMIN_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MAYA_EMAIL = "maya.cohen@example.com";
const MAYA: SessionUser = { id: "u-maya", email: MAYA_EMAIL, emailVerified: true, signInMethod: "slack" };

const maya = () => ctx.store.people.find((p) => p.email === MAYA_EMAIL)!;
const activeIds = async () => (await ctx.store.listPrizes({ includeHidden: true })).filter((p) => !p.isArchived).map((p) => p.id);
const names = async () => (await ctx.store.listPrizes({ includeHidden: true })).filter((p) => !p.isArchived).map((p) => p.name);

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.slack = new FakeSlackClient();
  ctx.user = OWNER;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("reorderPrizes() (MemoryStore, mirrors kudos_reorder_prizes())", () => {
  it("saves the whole order; archived prizes follow", async () => {
    const ids = await activeIds();
    const archived = ctx.store.prizes.find((p) => !p.isArchived)!;
    await ctx.store.setPrizeFlags(archived.id, { isArchived: true });
    const rest = ids.filter((id) => id !== archived.id).reverse();
    await ctx.store.reorderPrizes(rest);
    expect(await activeIds()).toEqual(rest);
    expect(ctx.store.prizes.find((p) => p.id === archived.id)!.sortOrder).toBe(rest.length);
    expect(rest.map((id) => ctx.store.prizes.find((p) => p.id === id)!.sortOrder)).toEqual(rest.map((_, i) => i));
  });

  it("refuses anything but exactly the current prizes, each once (nothing changes)", async () => {
    const ids = await activeIds();
    const before = await activeIds();
    for (const bad of [[], ids.slice(1), [...ids, "nope"], [ids[0]!, ...ids.slice(0, -1)]]) {
      await expect(ctx.store.reorderPrizes(bad)).rejects.toBeInstanceOf(PointsRuleError);
    }
    await expect(ctx.store.reorderPrizes(ids.slice(1))).rejects.toThrow(PRIZE_ORDER_CHANGED_TEXT);
    expect(await activeIds()).toEqual(before);
  });

  it("a new prize goes to the end, an edit keeps its place, a copy goes to the end", async () => {
    const ids = await activeIds();
    await ctx.store.reorderPrizes([...ids].reverse());
    const first = (await activeIds())[0]!;
    const parsed = parsePrizeForm("custom", (name) => ({ name: "Late lunch", pointCost: "40", category: "experiences", isPublished: "on", sortOrder: "0" })[name] ?? "");
    if (!parsed.ok) throw new Error(parsed.message);
    // The form sends no order now (an old form's "sortOrder" is ignored).
    expect(parsed.input.sortOrder).toBeUndefined();
    const added = await ctx.store.savePrize(null, parsed.input);
    expect((await activeIds()).at(-1)).toBe(added.id);
    const edited = ctx.store.prizes.find((p) => p.id === first)!;
    await ctx.store.savePrize(first, { ...parsed.input, name: `${edited.name}!` });
    expect((await activeIds())[0]).toBe(first);
    await expect(duplicatePrizeAction(null, (() => { const f = new FormData(); f.append("id", first); return f; })())).rejects.toThrow(/REDIRECT:\/admin\/prizes\//);
    expect((await names()).at(-1)).toMatch(/\(copy\)$/);
  });
});

describe("reorderPrizesAction", () => {
  it("an owner or an admin saves it; it drives the shop and the Slack redeem dropdown", async () => {
    const ids = (await activeIds()).reverse();
    expect(await reorderPrizesAction(ids)).toEqual({ ok: true, message: "Saved" });
    expect(await activeIds()).toEqual(ids);

    await ctx.store.setRole(maya().id, "admin");
    ctx.user = MAYA;
    const again = [...ids.slice(1), ids[0]!];
    expect(await reorderPrizesAction(again)).toEqual({ ok: true, message: "Saved" });

    // The shop grid: published prizes in that order.
    const shop = renderToStaticMarkup(await ShopPage({ searchParams: Promise.resolve({}) }));
    const shown = (await ctx.store.listPrizes()).map((p) => p.name);
    const positions = shown.map((n) => shop.indexOf(n.replace(/&/g, "&amp;").replace(/'/g, "&#x27;")));
    expect(positions.every((p) => p > -1)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(again.filter((id) => shown.includes(ctx.store.prizes.find((p) => p.id === id)!.name)).length).toBe(shown.length);

    // The Slack redeem dropdown: the same order (archived and hidden ones left out).
    const redeemable = redeemablePrizes(await ctx.store.listPrizes());
    const modal = redeemModal({ prizes: redeemable, available: 0, dollarsPerPoint: 0.1, approvalMode: "manual" }, null) as { blocks: { block_id?: string; element?: { options: { value: string }[] } }[] };
    const options = modal.blocks.find((b) => b.block_id === "redeem_prize")!.element!.options.map((o) => o.value);
    expect(options).toEqual(again.filter((id) => redeemable.some((p) => p.id === id)));
  });

  it("a member can't (assertAdmin() first, nothing changes)", async () => {
    const before = await activeIds();
    ctx.user = MAYA;
    await expect(reorderPrizesAction([...before].reverse())).rejects.toThrow();
    ctx.user = null;
    await expect(reorderPrizesAction([...before].reverse())).rejects.toThrow();
    expect(await activeIds()).toEqual(before);
  });

  it("a stale or bad list says reload, and nothing changes", async () => {
    const before = await activeIds();
    const stale = { ok: false, message: `${PRIZE_ORDER_CHANGED_TEXT}.` };
    expect(await reorderPrizesAction(before.slice(1))).toEqual(stale);
    expect(await reorderPrizesAction("not a list")).toEqual(stale);
    expect(await reorderPrizesAction([1, 2, 3])).toEqual(stale);
    expect(await reorderPrizesAction([])).toEqual(stale);
    expect(await activeIds()).toEqual(before);
  });
});

describe("Admin > Prizes page", () => {
  it("every prize that isn't archived gets a drag handle, in the saved order; archived ones don't", async () => {
    const archived = ctx.store.prizes.find((p) => !p.isArchived)!;
    await ctx.store.setPrizeFlags(archived.id, { isArchived: true });
    const page = renderToStaticMarkup(await AdminPrizesPage());
    const active = (await ctx.store.listPrizes({ includeHidden: true })).filter((p) => !p.isArchived);
    const handles = [...page.matchAll(/aria-label="Move ([^"]+)"/g)].map((m) => m[1]);
    expect(handles).toEqual(active.map((p) => p.name.replace(/&/g, "&amp;").replace(/'/g, "&#x27;")));
    expect(page).not.toContain(`aria-label="Move ${archived.name}"`);
    expect(page).toContain("Drag a prize by its handle");
    // The rows keep their Edit links and buttons.
    expect(page.match(/>Edit<\/a>/g)!.length).toBe(active.length + 1);
    // The prize form no longer has an Order box (the order is set here).
    const edit = renderToStaticMarkup(await EditPrizePage({ params: Promise.resolve({ id: active[0]!.id }), searchParams: Promise.resolve({}) }));
    const add = renderToStaticMarkup(await NewPrizePage({ searchParams: Promise.resolve({ type: "custom" }) }));
    expect(edit).toContain('name="isPublished"');
    expect(add).toContain('name="isPublished"');
    expect(edit).not.toContain('name="sortOrder"');
    expect(add).not.toContain('name="sortOrder"');
  });
});
