import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ledgerToCsv, redemptionsToCsv } from "@/lib/analytics/points-export";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { Kudos, LedgerEntry } from "@/lib/domain/types";
import { balanceOf, monthWindow, spendEstimate } from "@/lib/points/math";
import { weeklyRecapCard } from "@/lib/recap/card";
import { buildWeeklyRecap } from "@/lib/recap/recap";
import { runWeeklyRecap } from "@/lib/recap/run";
import { previousWeek } from "@/lib/recap/week";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
  deferred: [] as (() => Promise<void>)[],
}));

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
}));

const actions = await import("@/app/admin/points-actions");
const { GET: exportLedger } = await import("@/app/admin/export/ledger/route");
const { GET: exportRedemptions } = await import("@/app/admin/export/redemptions/route");

const data = buildFakeData();
const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MEMBER: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
const prize = (name: string) => ctx.store.prizes.find((p) => p.name.startsWith(name))!;
const byStatus = (status: string) => ctx.store.redemptions.find((r) => r.status === status)!;

function form(fields: Record<string, string | File | File[]>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) fd.append(k, value);
  }
  return fd;
}

async function run<T>(call: () => Promise<T>): Promise<{ result: T | null; redirect: string | null }> {
  try {
    return { result: await call(), redirect: null };
  } catch (error) {
    const m = /^REDIRECT:(.*)$/.exec((error as Error).message);
    if (!m) throw error;
    return { result: null, redirect: m[1]! };
  }
}

const transition = (id: string, to: string, extra: Record<string, string> = {}) =>
  actions.transitionRedemptionAction(null, form({ id, to, ...extra }));

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(data, new Date(), { kudosChannelId: "C0KUDOS" });
  // Give the seeded people Slack ids so DMs can be checked.
  ctx.store.people.forEach((p, i) => (p.slackUserId = `U0SEED${String(i + 1).padStart(2, "0")}`));
  ctx.slack = new FakeSlackClient();
  ctx.deferred = [];
  ctx.user = ADMIN;
});

const flush = async () => {
  while (ctx.deferred.length) await ctx.deferred.shift()!();
};

describe("admin points actions are admin-only", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["savePrizeAction", () => actions.savePrizeAction(null, form({ type: "custom", name: "Sneaky", category: "experiences", pointCost: "1" }))],
    ["removePrizeImageAction", () => actions.removePrizeImageAction(null, form({ imageId: "x" }))],
    ["setPrizeFlagsAction", () => actions.setPrizeFlagsAction(null, form({ id: "x", change: "archive" }))],
    ["duplicatePrizeAction", () => actions.duplicatePrizeAction(null, form({ id: "x" }))],
    ["transitionRedemptionAction", () => actions.transitionRedemptionAction(null, form({ id: "x", to: "approved" }))],
    ["adjustPointsAction", () => actions.adjustPointsAction(null, form({ personId: "x", amount: "1000", reason: "free points", requestKey: randomUUID() }))],
    ["savePointsSettingsAction", () => actions.savePointsSettingsAction(null, form({ monthlyAllowance: "100000" }))],
  ];
  for (const [name, call] of calls) {
    it(`${name} refuses members and signed-out callers, changing nothing`, async () => {
      ctx.user = MEMBER;
      const before = JSON.stringify({ ...ctx.store, giftCardCodes: [...ctx.store.giftCardCodes] });
      await expect(call()).rejects.toThrow(/not_allowlisted/);
      ctx.user = null;
      await expect(call()).rejects.toThrow(/signed_out/);
      expect(JSON.stringify({ ...ctx.store, giftCardCodes: [...ctx.store.giftCardCodes] })).toBe(before);
    });
  }

  it("the ledger and redemption exports refuse non-admins", async () => {
    ctx.user = MEMBER;
    expect((await exportLedger()).status).toBe(403);
    expect((await exportRedemptions()).status).toBe(403);
  });
});

describe("add prize wizard and catalogue", () => {
  it("creates a gift card with denominations and a Storage upload, then opens it", async () => {
    const photo = new File([new Uint8Array([137, 80, 78, 71])], "card.png", { type: "image/png" });
    const { redirect } = await run(() =>
      actions.savePrizeAction(
        null,
        form({
          type: "gift_card",
          name: "Bookshop gift card",
          brand: "Example Books",
          "denom.0.amount": "20",
          "denom.0.points": "200",
          "denom.1.amount": "40",
          "denom.1.points": "400",
          isPublished: "on",
          images: photo,
          imageAlt: "A gift card",
        }),
      ),
    );
    const created = prize("Bookshop gift card");
    expect(redirect).toBe(`/admin/prizes/${created.id}?saved=1`);
    expect(created).toMatchObject({ type: "gift_card", category: "gift_cards", isPublished: true, brand: "Example Books" });
    expect(created.denominations.map((d) => [d.valueCents, d.pointCost])).toEqual([
      [2000, 200],
      [4000, 400],
    ]);
    expect(created.images).toHaveLength(1);
    expect(created.images[0]!.storagePath).toMatch(new RegExp(`^prizes/${created.id}/[0-9a-f-]+\\.png$`));
    expect(ctx.store.uploads.get(created.images[0]!.storagePath!)?.contentType).toBe("image/png");
    expect((await ctx.store.listPrizes()).map((p) => p.name)).toContain("Bookshop gift card");
  });

  it("refuses unsupported or oversized photos before saving anything", async () => {
    const count = ctx.store.prizes.length;
    const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
    const big = new File([new Uint8Array(3 * 1024 * 1024)], "big.jpg", { type: "image/jpeg" });
    for (const file of [svg, big]) {
      const result = await actions.savePrizeAction(null, form({ type: "custom", name: "X", category: "experiences", pointCost: "10", images: file }));
      expect(result).toMatchObject({ ok: false });
    }
    expect(ctx.store.prizes).toHaveLength(count);
  });

  it("edits apparel: per-variant stock, retiring a variant, adding one; the type can't change", async () => {
    const shirt = prize("Team T-shirt");
    const fields: Record<string, string> = { id: shirt.id, type: "apparel", name: "Team T-shirt", pointCost: "220", isPublished: "on" };
    // Keep only the first two variants, change one stock, add a new one.
    shirt.variants.slice(0, 2).forEach((v, i) => {
      fields[`variant.${i}.id`] = v.id;
      fields[`variant.${i}.size`] = v.size;
      fields[`variant.${i}.color`] = v.color;
      fields[`variant.${i}.stock`] = i === 0 ? "9" : String(v.stock);
    });
    Object.assign(fields, { "variant.2.size": "XXL", "variant.2.color": "Navy", "variant.2.stock": "1" });
    expect(await actions.savePrizeAction(null, form(fields))).toMatchObject({ ok: true });
    const saved = prize("Team T-shirt");
    expect(saved.pointCost).toBe(220);
    const active = saved.variants.filter((v) => v.isActive);
    expect(active.map((v) => `${v.size}/${v.color}/${v.stock}`)).toEqual(["S/Navy/9", "M/Navy/4", "XXL/Navy/1"]);
    // Retired variants stay (old redemptions point at them) but aren't offered.
    expect(saved.variants.filter((v) => !v.isActive)).toHaveLength(6);
    expect(await actions.savePrizeAction(null, form({ ...fields, type: "custom", category: "experiences" }))).toMatchObject({
      ok: false,
      message: expect.stringMatching(/type can't change/),
    });
  });

  it("saving an edit doesn't undo stock that was reserved while the form was open", async () => {
    const shirt = prize("Team T-shirt");
    const variant = shirt.variants[0]!; // S · Navy
    const loaded = variant.stock; // 3 when the form loads
    const fields: Record<string, string> = { id: shirt.id, type: "apparel", name: "Team T-shirt", pointCost: "200", isPublished: "on" };
    shirt.variants.forEach((v, i) => {
      Object.assign(fields, { [`variant.${i}.id`]: v.id, [`variant.${i}.size`]: v.size, [`variant.${i}.color`]: v.color, [`variant.${i}.stock`]: String(v.stock), [`variant.${i}.stockWas`]: String(v.stock) });
    });
    // Meanwhile two people redeem S · Navy.
    const people = ctx.store.people.slice(10, 12);
    for (const p of people) {
      await ctx.store.adjustPoints({ personId: p.id, amount: 500, reason: "test", actor: "test" });
      await ctx.store.requestRedemption({
        personId: p.id,
        prizeId: shirt.id,
        denominationId: null,
        variantId: variant.id,
        shipping: { name: "A", line1: "1 Example St", line2: null, city: "Sampletown", region: null, postalCode: "1", country: "Example Country", phone: "+1 555 0100" },
      });
    }
    expect(prize("Team T-shirt").variants[0]!.stock).toBe(loaded - 2);
    // The admin only fixes the description.
    expect(await actions.savePrizeAction(null, form({ ...fields, description: "Now with a typo fixed" }))).toMatchObject({ ok: true });
    expect(prize("Team T-shirt").variants[0]!.stock).toBe(loaded - 2);
    // Typing a new number does set it.
    expect(await actions.savePrizeAction(null, form({ ...fields, "variant.0.stock": "10" }))).toMatchObject({ ok: true });
    expect(prize("Team T-shirt").variants[0]!.stock).toBe(10);
  });

  it("custom prize stock: unchanged keeps the current count, a new number replaces it", async () => {
    const lunch = prize("Team lunch on us");
    lunch.stock = 4;
    const base = { id: lunch.id, type: "custom", name: lunch.name, category: "experiences", pointCost: "300", isPublished: "on", stock: "4", stockWas: "4" };
    lunch.stock = 3; // someone redeemed one meanwhile
    await actions.savePrizeAction(null, form(base));
    expect(prize("Team lunch on us").stock).toBe(3);
    await actions.savePrizeAction(null, form({ ...base, stock: "" }));
    expect(prize("Team lunch on us").stock).toBeNull();
  });

  it("duplicates a prize as an unpublished copy with its options and photos", async () => {
    const shirt = prize("Team T-shirt");
    const { redirect } = await run(() => actions.duplicatePrizeAction(null, form({ id: shirt.id })));
    const copy = prize("Team T-shirt (copy)");
    expect(redirect).toBe(`/admin/prizes/${copy.id}?copied=1`);
    expect(copy).toMatchObject({ isPublished: false, isArchived: false, pointCost: 200 });
    expect(copy.variants).toHaveLength(8);
    expect(copy.images.map((i) => i.url)).toEqual(shirt.images.map((i) => i.url));
    expect((await ctx.store.listPrizes()).map((p) => p.id)).not.toContain(copy.id);
  });

  it("archive hides a prize from the shop but keeps it (and its history); unpublish too", async () => {
    const lunch = prize("Team lunch on us");
    expect(await actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "archive" }))).toMatchObject({ ok: true });
    expect((await ctx.store.listPrizes()).map((p) => p.id)).not.toContain(lunch.id);
    expect((await ctx.store.listPrizes({ includeHidden: true })).map((p) => p.id)).toContain(lunch.id);
    expect(ctx.store.redemptions.some((r) => r.prizeId === lunch.id)).toBe(true);
    // Restoring brings it back as a draft, not straight into the shop.
    expect(await actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "unarchive" }))).toMatchObject({ ok: true });
    expect(prize("Team lunch on us")).toMatchObject({ isArchived: false, isPublished: false });
    expect((await ctx.store.listPrizes()).map((p) => p.id)).not.toContain(lunch.id);
    await actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "publish" }));
    expect((await ctx.store.listPrizes()).map((p) => p.id)).toContain(lunch.id);
    await actions.setPrizeFlagsAction(null, form({ id: lunch.id, change: "unpublish" }));
    expect((await ctx.store.listPrizes()).map((p) => p.id)).not.toContain(lunch.id);
  });
});

describe("fulfillment queue transitions (manual provider)", () => {
  it("approve keeps the hold and DMs the requester", async () => {
    const r = byStatus("requested");
    const before = balanceOf(ctx.store.ledger, r.personId);
    expect(await transition(r.id, "approved")).toMatchObject({ ok: true, message: expect.stringMatching(/^Approved/) });
    expect(balanceOf(ctx.store.ledger, r.personId)).toEqual(before);
    await flush();
    expect(ctx.slack.posted.at(-1)!.text).toMatch(/was approved/);
  });

  it("decline before ordered returns the points (and the stock) with a note", async () => {
    const r = ctx.store.redemptions.find((x) => x.status === "requested" && x.variantId)!;
    const variant = prize("Team T-shirt").variants.find((v) => v.id === r.variantId)!;
    const stock = variant.stock;
    const before = balanceOf(ctx.store.ledger, r.personId).available;
    expect(await transition(r.id, "declined", { note: "That size is discontinued" })).toMatchObject({
      ok: true,
      message: expect.stringContaining(`${r.points} points went back`),
    });
    expect(balanceOf(ctx.store.ledger, r.personId).available).toBe(before + r.points);
    expect(prize("Team T-shirt").variants.find((v) => v.id === r.variantId)!.stock).toBe(stock + 1);
    await flush();
    expect(JSON.stringify(ctx.slack.posted.at(-1)!.blocks)).toContain("That size is discontinued");
  });

  it("refuses to decline after the order is placed", async () => {
    for (const status of ["ordered", "shipped", "delivered"]) {
      const r = byStatus(status);
      const before = ctx.store.ledger.length;
      expect(await transition(r.id, "declined")).toEqual({
        ok: false,
        message: `Cannot decline once the order is placed (it is ${status}); use a manual points adjustment instead.`,
      });
      expect(ctx.store.ledger).toHaveLength(before);
    }
  });

  it("ordered spends the hold exactly once; shipped and delivered don't charge again", async () => {
    const r = byStatus("approved");
    const available = balanceOf(ctx.store.ledger, r.personId).available;
    expect(await transition(r.id, "ordered", { providerRef: "RECEIPT-1" })).toMatchObject({ ok: true });
    expect(await transition(r.id, "ordered")).toMatchObject({ ok: false });
    await transition(r.id, "delivered");
    expect(ctx.store.ledger.filter((e) => e.redemptionId === r.id).map((e) => e.kind).sort()).toEqual(["hold", "spend"]);
    expect(balanceOf(ctx.store.ledger, r.personId).available).toBe(available);
    expect(ctx.store.redemptions.find((x) => x.id === r.id)).toMatchObject({ status: "delivered", providerRef: "RECEIPT-1" });
  });

  it("shipping a gift card stores the code apart and sends it to the requester only", async () => {
    const r = byStatus("ordered");
    expect(await transition(r.id, "shipped", { giftCardCode: "TEST-CODE-1111" })).toMatchObject({ ok: true, message: expect.stringMatching(/Code saved/) });
    expect(await ctx.store.getGiftCardCode(r.id)).toBe("TEST-CODE-1111");
    expect(JSON.stringify(ctx.store.redemptions)).not.toContain("TEST-CODE-1111");
    await flush();
    const requester = ctx.store.people.find((p) => p.id === r.personId)!;
    expect(ctx.slack.postsTo(requester.slackUserId!).at(-1)!.blocks!.some((b) => JSON.stringify(b).includes("TEST-CODE-1111"))).toBe(true);
  });

  it("refuses non-https tracking links and unknown statuses", async () => {
    const r = byStatus("shipped");
    const ordered = byStatus("ordered");
    expect(await transition(ordered.id, "shipped", { trackingUrl: "http://tracking.example.com/1" })).toEqual({
      ok: false,
      message: "Tracking links must start with https://",
    });
    expect(await transition(r.id, "requested")).toMatchObject({ ok: false });
    expect(await transition(r.id, "refunded")).toMatchObject({ ok: false });
  });
});

describe("manual adjustments and settings", () => {
  it("needs a reason, never goes below zero, and lands in the ledger", async () => {
    const person = ctx.store.people[9]!;
    const available = balanceOf(ctx.store.ledger, person.id).available;
    expect(await actions.adjustPointsAction(null, form({ personId: person.id, amount: "50", reason: "", requestKey: randomUUID() }))).toMatchObject({ ok: false });
    expect(await actions.adjustPointsAction(null, form({ personId: person.id, amount: "0", reason: "nothing", requestKey: randomUUID() }))).toMatchObject({ ok: false });
    expect(await actions.adjustPointsAction(null, form({ personId: person.id, amount: String(-(available + 1)), reason: "too much", requestKey: randomUUID() }))).toMatchObject({
      ok: false,
      message: expect.stringMatching(/below zero/),
    });
    expect(await actions.adjustPointsAction(null, form({ personId: person.id, amount: "+50", reason: "Prize never arrived", requestKey: randomUUID() }))).toEqual({
      ok: true,
      message: "Added 50 points.",
    });
    expect(ctx.store.ledger.at(-1)).toMatchObject({ kind: "adjust", amount: 50, reason: "Prize never arrived", createdBy: ADMIN.email });
    expect(balanceOf(ctx.store.ledger, person.id).available).toBe(available + 50);
  });

  it("saves the points settings and validates them", async () => {
    const valid = { pointsEnabled: "on", monthlyAllowance: "150", pointOptions: "5, 15, 30", dollarsPerPoint: "0.05", fulfillmentChannelId: "C0FULFIL1" };
    expect(await actions.savePointsSettingsAction(null, form(valid))).toMatchObject({ ok: true });
    expect(ctx.store.settings).toMatchObject({
      pointsEnabled: true,
      monthlyAllowance: 150,
      pointOptions: [0, 5, 15, 30],
      leaderboardEnabled: false,
      dollarsPerPoint: 0.05,
      fulfillmentChannelId: "C0FULFIL1",
    });
    for (const bad of [{ monthlyAllowance: "-1" }, { pointOptions: "ten" }, { dollarsPerPoint: "cheap" }, { fulfillmentChannelId: "#fulfil" }]) {
      expect(await actions.savePointsSettingsAction(null, form({ ...valid, ...bad })), JSON.stringify(bad)).toMatchObject({ ok: false });
    }
    // Turning points off.
    await actions.savePointsSettingsAction(null, form({ ...valid, pointsEnabled: "" }));
    expect(ctx.store.settings.pointsEnabled).toBe(false);
  });

  it("the spend estimate is points finally spent this month × the rate", async () => {
    const month = monthWindow(new Date(), "Asia/Hebron");
    const spent = ctx.store.ledger.filter((e) => e.kind === "spend" && e.createdAt >= month.start).reduce((n, e) => n + e.amount, 0);
    expect(spendEstimate(ctx.store.ledger, month, 0.1)).toEqual({ points: spent, dollars: Math.round(spent * 10) / 100 });
    await transition(byStatus("approved").id, "ordered");
    expect(spendEstimate(ctx.store.ledger, month, 0.1).points).toBe(spent + 300);
    expect(spendEstimate(ctx.store.ledger, month, 0.25).dollars).toBe(Math.round((spent + 300) * 25) / 100);
  });
});

describe("CSV exports", () => {
  it("export the ledger and redemptions with shipping details but never gift-card codes", async () => {
    await transition(byStatus("ordered").id, "shipped", { giftCardCode: "TEST-CODE-2222" });
    const ledger = await (await exportLedger()).text();
    const redemptions = await (await exportRedemptions()).text();
    // Rewards brought three columns at the end (source, its id, "Survey reward: <title>").
    expect(ledger.split("\r\n")[0]).toBe("created_at_utc,local_date,kind,person,person_email,amount,giver,giver_email,kudos_id,redemption_id,reason,created_by,source,source_id,source_label");
    expect(ledger.split("\r\n").filter(Boolean)).toHaveLength(ctx.store.ledger.length + 1);
    expect(ledger).toContain(",adjust,Maya Cohen,maya.cohen@example.com,300,");
    expect(redemptions.split("\r\n")[0]).toMatch(/^requested_at_utc,local_date,status,person,person_email,prize,option,points,estimated_usd,/);
    expect(redemptions).toContain("Team T-shirt,M · Navy,200,20.00");
    expect(redemptions).toContain("Sampletown");
    for (const csv of [ledger, redemptions]) expect(csv).not.toContain("TEST-CODE-2222");
  });

  it("neutralize spreadsheet formulas in admin-written text", () => {
    const entry: LedgerEntry = { ...ctx.store.ledger[0]!, kind: "adjust", reason: "=HYPERLINK(\"http://x\")", amount: -5 };
    expect(ledgerToCsv([entry], ctx.store.people, "Asia/Hebron")).toContain(`"'=HYPERLINK(""http://x"")"`);
    const r = { ...ctx.store.redemptions[0]!, adminNote: "+cmd" };
    expect(redemptionsToCsv([r], ctx.store.people, 0.1, "Asia/Hebron")).toContain("'+cmd");
  });

  it("write negative amounts as numbers a spreadsheet can sum", () => {
    const entry: LedgerEntry = { ...ctx.store.ledger[0]!, kind: "adjust", reason: "Duplicate", amount: -20 };
    const row = ledgerToCsv([entry], ctx.store.people, "Asia/Hebron").split("\r\n")[1]!;
    expect(row).toContain(",-20,");
    expect(row).not.toContain("'-20");
  });
});

describe("weekly recap with points", () => {
  const now = new Date("2026-11-15T06:00:00Z");
  const week = previousWeek(now, "Asia/Hebron");
  const at = new Date(week.start.getTime() + 86_400_000);
  const kudos = (id: string, giverId: string, recipientIds: string[]): Kudos => ({
    id,
    giverId,
    recipientIds,
    templateId: null,
    message: "thanks",
    source: "modal",
    contextPermalink: null,
    slackChannelId: null,
    slackMessageTs: null,
    createdAt: at,
  });
  const give = (kudosId: string, giverId: string, personId: string, amount: number): LedgerEntry => ({
    id: `g-${kudosId}-${personId}`,
    kind: "give",
    personId,
    amount,
    giverId,
    kudosId,
    redemptionId: null,
    reason: null,
    createdBy: null,
    createdAt: at,
  });

  function setup(pointsEnabled: boolean) {
    const store = new MemoryStore({
      people: ["ana", "ben", "cy", "dee"].map((id) => ({
        id,
        slackUserId: `U0${id.toUpperCase()}`,
        email: `${id}@example.com`,
        displayName: id,
        realName: null,
        avatarUrl: null,
        title: null,
        isActive: true,
        isBot: false,
      })),
      kudos: [kudos("k1", "ana", ["ben", "cy"]), kudos("k2", "dee", ["cy"])],
      ledger: [give("k1", "ana", "ben", 25), give("k1", "ana", "cy", 10), give("k2", "dee", "cy", 50)],
    });
    store.settings = { ...store.settings, kudosChannelId: "C0KUDOS", pointsEnabled };
    return { store, slack: new FakeSlackClient() };
  }

  it("adds the top point earners when points are on", async () => {
    const deps = setup(true);
    await runWeeklyRecap(deps, { now, timeZone: "Asia/Hebron" });
    const text = JSON.stringify(deps.slack.posted[0]!.blocks);
    expect(text).toContain("*Top point earners*\\n🥇 <@U0CY> · 60 points\\n🥈 <@U0BEN> · 25 points");
  });

  it("is exactly the Phase 1 recap when points are off", async () => {
    const off = setup(false);
    await runWeeklyRecap(off, { now, timeZone: "Asia/Hebron" });
    const posted = off.slack.posted[0]!;
    expect(JSON.stringify(posted.blocks)).not.toMatch(/point/i);
    const phase1 = buildWeeklyRecap(off.store.kudos, week);
    const people = new Map(off.store.people.map((p) => [p.id, p]));
    expect(posted.blocks).toEqual(weeklyRecapCard(phase1, week, people).blocks);
  });
});

describe("F26: the redemptions CSV leaves out street addresses and phone numbers", () => {
  it("keeps name, city and country; drops street, postal code and phone", () => {
    const shirt = ctx.store.redemptions.find((r) => r.shipping)!;
    const r = { ...shirt, shipping: { name: "Ship Name", line1: "12 Secret Street", line2: "Flat 3", city: "Sampletown", region: "Example Region", postalCode: "99999", country: "Example Country", phone: "+1 555 0199" } };
    const csv = redemptionsToCsv([r], ctx.store.people, 0.1, "Asia/Hebron");
    const [header, row] = csv.split("\r\n");
    expect(header).not.toMatch(/ship_line1|ship_line2|ship_postal_code|ship_phone|ship_region/);
    expect(header).toMatch(/ship_name,ship_city,ship_country/);
    expect(row).toContain("Ship Name,Sampletown,Example Country");
    for (const secret of ["12 Secret Street", "Flat 3", "99999", "555 0199"]) expect(csv).not.toContain(secret);
  });
});
