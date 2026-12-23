/**
 * Results (step 5) and exports (anonymity rule 6): participation as counts (names only for
 * attributed), the lock notice with its reason, aggregates once unlocked (eNPS, categories, the
 * distributions, written answers without names), the pulse trend (locked rounds left out), and the
 * CSV: totals only for anonymous surveys, per-person rows only for attributed ones.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import type { SurveyInput } from "@/lib/surveys/rules";
import { plainNumbers } from "../render";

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

const { default: ResultsPage } = await import("@/app/admin/surveys/[id]/results/page");
const { GET: exportGET } = await import("@/app/admin/surveys/[id]/export/route");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const MEMBER: SessionUser = { id: "u-noa", email: "noa.shapiro@example.com", emailVerified: true, signInMethod: "slack" };
const DAY = 86_400_000;
const SECRET_TEXT = "the coffee machine needs fixing";

const input = (over: Partial<SurveyInput> = {}): SurveyInput => ({
  kind: "pulse", title: "Team pulse", intro: "", anonymity: "anonymous", audience: "everyone", cadence: "monthly", cadenceDay: 1, onboardingDay: null, opensAt: null,
  closeAfterDays: 7, announce: false,
  questions: [
    { type: "enps", prompt: "Recommend?", options: [], required: true, category: null },
    { type: "scale", prompt: "Noticed?", options: [], required: true, category: "Recognition" },
    { type: "single", prompt: "Office days?", options: ["One", "Two"], required: false, category: null },
    { type: "text", prompt: "Anything else?", options: [], required: false, category: null },
  ],
  ...over,
});

let now: Date;
let people: { id: string; name: string }[];

async function liveSurvey(over: Partial<SurveyInput> = {}) {
  const id = await ctx.store.saveSurvey(null, input(over));
  await ctx.store.setSurveyStatus(id, "live");
  return id;
}
async function round(surveyId: string, key: string) {
  return (await ctx.store.openSurveyRound({ surveyId, roundKey: key, personId: null, opensAt: now, closesAt: new Date(now.getTime() + 7 * DAY) })).round;
}
async function answer(surveyId: string, roundId: string, who: number, enps: number, scale: number, text?: string) {
  const q = (await ctx.store.getSurvey(surveyId))!.questions;
  await ctx.store.inviteToSurveyRound(roundId, people[who]!.id);
  return ctx.store.submitSurveyResponse({
    roundId,
    personId: people[who]!.id,
    answers: { [q[0]!.id]: enps, [q[1]!.id]: scale, [q[2]!.id]: "Two", ...(text ? { [q[3]!.id]: text } : {}) },
    requestKey: `form-key-${roundId}-${who}`,
  });
}
const page = async (surveyId: string, roundId?: string) => plainNumbers(renderToStaticMarkup(await ResultsPage({ params: Promise.resolve({ id: surveyId }), searchParams: Promise.resolve(roundId ? { round: roundId } : {}) })));
const csv = (surveyId: string, roundId: string, view?: string) =>
  exportGET(new Request(`https://kudos.example.com/admin/surveys/${surveyId}/export?round=${roundId}${view ? `&view=${view}` : ""}`), { params: Promise.resolve({ id: surveyId }) });

beforeEach(() => {
  now = new Date("2026-12-01T06:00:00Z");
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), now, { kudosChannelId: "C0KUDOS" });
  ctx.store.now = () => now;
  ctx.slack = new FakeSlackClient();
  ctx.user = OWNER;
  people = ctx.store.people.filter((p) => p.isActive && !p.isBot).map((p) => ({ id: p.id, name: p.realName ?? p.displayName }));
});

describe("an anonymous round", () => {
  it("while open: participation counts, the lock notice, no totals, no names, no export", async () => {
    const id = await liveSurvey();
    const r = await round(id, "2026-12");
    for (let i = 0; i < 4; i += 1) await answer(id, r.id, i, 9, 4, `${SECRET_TEXT} ${i}`);
    const html = await page(id);
    expect(html).toContain("Results are locked until this round is closed");
    expect(html).toContain("4 of 4 answered");
    expect(html).toContain("Anonymous: counts only, never names.");
    for (const p of people.slice(0, 4)) expect(html).not.toContain(p.name);
    expect(html).not.toContain(SECRET_TEXT);
    expect(html).not.toContain("Download");
    expect((await csv(id, r.id)).status).toBe(409);
  });

  it("closed with too few answers: still locked, saying how many and how many it needs", async () => {
    const id = await liveSurvey();
    const r = await round(id, "2026-12");
    await answer(id, r.id, 0, 9, 4, SECRET_TEXT);
    await answer(id, r.id, 1, 3, 2);
    await ctx.store.closeSurveyRound(r.id);
    const html = await page(id);
    expect(html).toContain("Results stay locked: 2 people answered, and an anonymous survey needs at least 3 people");
    expect(html).not.toContain(SECRET_TEXT);
  });

  it("closed with enough: eNPS with its split, category averages, distributions, written answers without names; totals-only CSV", async () => {
    const id = await liveSurvey();
    const r = await round(id, "2026-12");
    await answer(id, r.id, 0, 10, 5, SECRET_TEXT);
    await answer(id, r.id, 1, 9, 4);
    await answer(id, r.id, 2, 6, 3);
    await ctx.store.closeSurveyRound(r.id);
    const html = await page(id);
    expect(html).toContain('<span class="enps-score">+33</span>');
    expect(html).toContain("Detractors (0–6): 1");
    expect(html).toContain("Promoters (9–10): 2");
    expect(html).toContain("<h2>Categories</h2>");
    expect(html).toContain("Recognition");
    expect(html).toContain("Average <strong>4.0</strong> of 5");
    expect(html).toContain(SECRET_TEXT);
    expect(html).toContain("Shown in a random order.");
    for (const p of people.slice(0, 3)) expect(html).not.toContain(p.name);
    expect(html).toContain("Download totals (CSV)");
    expect(html).not.toContain("Download each person");
    const res = await csv(id, r.id);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.split("\r\n")[0]).toBe("question_number,question,type,category,answer,count,answered");
    expect(text).toContain("1,Recommend?,enps,,eNPS,33,3");
    expect(text).toContain("4,Anything else?,text,,written answers,1,1");
    expect(text).not.toContain(SECRET_TEXT);
    for (const p of people.slice(0, 3)) expect(text).not.toContain(p.name);
    expect((await csv(id, r.id, "people")).status).toBe(403);
  });
});

describe("an attributed round", () => {
  it("shows who answered and each person's answers, and may export them; members get 403", async () => {
    const id = await liveSurvey({ anonymity: "attributed" });
    const r = await round(id, "2026-12");
    await answer(id, r.id, 0, 10, 5, SECRET_TEXT);
    const html = await page(id);
    expect(html).toContain(`Answered: ${people[0]!.name}`);
    expect(html).toContain("Each person&#x27;s answers");
    const res = await csv(id, r.id, "people");
    const text = await res.text();
    expect(text.split("\r\n")[0]).toBe("person,person_email,submitted_at_utc,1. Recommend?,2. Noticed?,3. Office days?,4. Anything else?");
    expect(text).toContain(`${people[0]!.name},`);
    expect(text).toContain(SECRET_TEXT);
    ctx.user = MEMBER;
    expect((await csv(id, r.id)).status).toBe(403);
    await expect(page(id)).rejects.toThrow(/REDIRECT:\/not-allowed/);
  });
});

describe("the pulse trend", () => {
  it("lists closed rounds oldest first with eNPS and category averages, leaving out a round that stayed locked", async () => {
    const id = await liveSurvey();
    const oct = await round(id, "2026-10");
    for (let i = 0; i < 3; i += 1) await answer(id, oct.id, i, 10, 5);
    await ctx.store.closeSurveyRound(oct.id);
    const nov = await round(id, "2026-11");
    await answer(id, nov.id, 0, 0, 1);
    await ctx.store.closeSurveyRound(nov.id);
    const dec = await round(id, "2026-12");
    for (let i = 0; i < 4; i += 1) await answer(id, dec.id, i, i < 2 ? 9 : 5, 3);
    await ctx.store.closeSurveyRound(dec.id);
    const html = await page(id, dec.id);
    const trend = html.slice(html.indexOf("<h2>Trend</h2>"));
    expect(trend).toContain("October 2026");
    expect(trend).toContain("December 2026");
    expect(trend).not.toContain("November 2026");
    expect(trend.indexOf("October 2026")).toBeLessThan(trend.indexOf("December 2026"));
    expect(trend).toContain("+100");
    expect(trend).toContain("5.0");
    expect(trend).toContain("3.0");
  });
});
