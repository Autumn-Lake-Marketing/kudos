/**
 * The ledger's `reward` kind (step 3): a survey reward counts like a positive adjustment in every
 * balance path (the pure math, MemoryStore, the web balance, `/kudos-balance`, Admin → Points and
 * the ledger CSV), never in the leaderboard (only kudos points from teammates count there, as
 * before), and never uses anyone's giving allowance. The SQL side (points_available(),
 * points_balances(), points_leaderboard()) is in test/db/surveys.test.ts.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { ledgerToCsv, LEDGER_COLUMNS } from "@/lib/analytics/points-export";
import { MemoryStore } from "@/lib/data/memory-store";
import type { LedgerEntry } from "@/lib/domain/types";
import { allowanceUsed, balanceOf, leaderboard, lifetimeReceived } from "@/lib/points/math";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import { handleSlashCommand } from "@/lib/slack/handlers";
import { BALANCE_COMMAND } from "@/lib/slack/ids";
import { rewardLabel, rewardLabels } from "@/lib/surveys/ledger";
import { commandParams, setup } from "../slack/fixtures";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
  slack: null as unknown as FakeSlackClient,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => ctx.slack,
  getAdminDeps: async () => ({ store: ctx.store, slack: ctx.slack }),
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

const { default: HomePage } = await import("@/app/page");
const { default: PointsAdminPage } = await import("@/app/admin/points/page");
const { GET: exportLedger } = await import("@/app/admin/export/ledger/route");

const at = new Date("2026-12-01T08:00:00Z");
const entry = (e: Partial<LedgerEntry> & Pick<LedgerEntry, "kind" | "personId" | "amount">): LedgerEntry => ({
  id: `e-${Math.random().toString(36).slice(2)}`,
  giverId: null,
  kudosId: null,
  redemptionId: null,
  reason: null,
  createdBy: null,
  createdAt: at,
  ...e,
});

describe("the pure math", () => {
  const ledger = [
    entry({ kind: "give", personId: "ann", amount: 25, giverId: "ben", kudosId: "k1" }),
    entry({ kind: "reward", personId: "ann", amount: 40, source: "survey", sourceId: "round-1" }),
    entry({ kind: "adjust", personId: "ann", amount: -5, reason: "Fix" }),
    entry({ kind: "hold", personId: "ann", amount: 10, redemptionId: "r1" }),
    entry({ kind: "reward", personId: "ben", amount: 15, source: "survey", sourceId: "round-1" }),
  ];

  it("a reward is earned and spendable, like a positive adjustment, and counts in what they've received", () => {
    expect(balanceOf(ledger, "ann")).toEqual({ earned: 60, held: 10, spent: 0, available: 50 });
    expect(lifetimeReceived(ledger, "ann")).toBe(65);
    expect(balanceOf(ledger, "ben")).toEqual({ earned: 15, held: 0, spent: 0, available: 15 });
  });

  it("the leaderboard stays kudos points from teammates only (rewards don't count, as adjustments never did)", () => {
    expect(leaderboard(ledger)).toEqual([{ personId: "ann", earned: 25, givers: 1 }]);
  });

  it("a reward never uses anyone's giving allowance", () => {
    expect(allowanceUsed(ledger, "ben", { start: null, end: null })).toBe(25);
    expect(allowanceUsed(ledger, "ann", { start: null, end: null })).toBe(0);
  });

  it("labels a survey reward with its survey's title", () => {
    expect(rewardLabel({ source: "survey", sourceId: "round-1" }, new Map([["round-1", "December pulse"]]))).toBe("Survey reward: December pulse");
    expect(rewardLabel({ source: "survey", sourceId: "gone" }, new Map())).toBe("Survey reward");
  });
});

describe("rewards everywhere a balance shows", () => {
  const MAYA = "maya.cohen@example.com";
  let mayaId: string;
  let roundId: string;

  beforeEach(async () => {
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    ctx.slack = new FakeSlackClient();
    mayaId = ctx.store.people.find((p) => p.email === MAYA)!.id;
    const surveyId = await ctx.store.saveSurvey(null, {
      kind: "pulse", title: "December pulse", intro: "", anonymity: "anonymous", audience: "everyone", cadence: "monthly", cadenceDay: 1,
      onboardingDay: null, opensAt: null, closeAfterDays: 7, announce: false, rewardPoints: 70,
      questions: [{ type: "enps", prompt: "Recommend?", options: [], required: true, category: null }],
    });
    await ctx.store.setSurveyStatus(surveyId, "live");
    const now = new Date();
    roundId = (await ctx.store.openSurveyRound({ surveyId, roundKey: "2026-12", personId: null, opensAt: now, closesAt: new Date(now.getTime() + 86_400_000) })).round.id;
    const q = (await ctx.store.getSurvey(surveyId))!.questions[0]!.id;
    expect(await ctx.store.submitSurveyResponse({ roundId, personId: mayaId, answers: { [q]: 9 }, requestKey: "form-key-maya" })).toEqual({ submitted: true, rewardPoints: 70 });
  });

  it("MemoryStore's balances and the web balance include it", async () => {
    const before = balanceOf(ctx.store.ledger.filter((e) => e.kind !== "reward"), mayaId);
    const row = (await ctx.store.pointsBalances()).find((r) => r.personId === mayaId)!;
    expect(row.available).toBe(before.available + 70);
    expect(row.earned).toBe(before.earned + 70);
    ctx.user = { id: "u-maya", email: MAYA, emailVerified: true, signInMethod: "slack" };
    const home = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(home).toContain(row.available.toLocaleString("en-US"));
  });

  it("/kudos-balance includes it", async () => {
    const s = setup();
    s.store.people = ctx.store.people;
    s.store.ledger = ctx.store.ledger;
    const maya = s.store.people.find((p) => p.id === mayaId)!;
    s.store.people = s.store.people.map((p) => (p.id === mayaId ? { ...p, slackUserId: "U0MAYA" } : p));
    s.slack.users.push({ id: "U0MAYA", profile: { email: maya.email!, display_name: "Maya", real_name: "Maya Cohen" } });
    const res = await handleSlashCommand(s.deps, commandParams(BALANCE_COMMAND, "", "U0MAYA"));
    const text = ((await res.json()) as { text: string }).text;
    expect(text).toContain(`*${balanceOf(s.store.ledger, mayaId).available.toLocaleString("en-US")} points* to spend`);
  });

  it("Admin → Points shows it as \"Survey reward: <title>\" and counts it in the balances", async () => {
    ctx.user = { id: "u-owner", email: ADMIN_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
    const html = renderToStaticMarkup(await PointsAdminPage({ searchParams: Promise.resolve({ tab: "balances" }) }));
    expect(html).toContain("Survey reward: December pulse");
    expect(html).toContain("<td>Reward</td>");
    expect(html).toContain(balanceOf(ctx.store.ledger, mayaId).available.toLocaleString("en-US"));
    expect(await rewardLabels(ctx.store, ctx.store.ledger)).toEqual(new Map([[ctx.store.ledger.find((e) => e.kind === "reward")!.id, "Survey reward: December pulse"]]));
  });

  it("the ledger CSV has the reward's source, its round and its label (and no reason)", async () => {
    expect(LEDGER_COLUMNS.slice(-3)).toEqual(["source", "source_id", "source_label"]);
    const reward = ctx.store.ledger.find((e) => e.kind === "reward")!;
    const line = ledgerToCsv([reward], ctx.store.people, "Asia/Hebron", new Map([[reward.id, "Survey reward: December pulse"]])).split("\r\n")[1]!;
    expect(line).toMatch(/^[^,]+,[^,]+,reward,Maya Cohen,maya\.cohen@example\.com,70,,,,,,,survey,/);
    expect(line.endsWith(`,survey,${roundId},Survey reward: December pulse`)).toBe(true);
    ctx.user = { id: "u-owner", email: ADMIN_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
    const csv = await (await exportLedger()).text();
    expect(csv).toContain(`,survey,${roundId},Survey reward: December pulse\r\n`);
    // Older entries get empty source columns.
    expect(csv.split("\r\n").find((l) => l.includes(",give,"))).toMatch(/,,,$/);
  });
});
