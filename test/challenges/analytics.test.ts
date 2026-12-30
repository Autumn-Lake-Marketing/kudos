/** Analytics (step 9): awards given and challenges completed in the selected range, and claims waiting now. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { recognitionCounts } from "@/lib/analytics/analytics";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { plainNumbers } from "../render";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
const { default: AnalyticsPage } = await import("@/app/admin/page");

const at = (iso: string) => new Date(iso);
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.user = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
});

describe("recognitionCounts()", () => {
  it("counts grants made and claims approved inside the range only", () => {
    const range = { start: at("2026-11-01T00:00:00Z"), end: at("2026-12-01T00:00:00Z") };
    const grants = [{ createdAt: at("2026-10-31T23:59:59Z") }, { createdAt: at("2026-11-01T00:00:00Z") }, { createdAt: at("2026-11-30T23:59:59Z") }, { createdAt: at("2026-12-01T00:00:00Z") }];
    const claims = [
      { status: "approved", reviewedAt: at("2026-11-15T10:00:00Z") },
      { status: "approved", reviewedAt: at("2026-12-02T10:00:00Z") },
      { status: "rejected", reviewedAt: at("2026-11-15T10:00:00Z") },
    ];
    expect(recognitionCounts(grants, claims, range)).toEqual({ awardsGiven: 2, challengesCompleted: 1 });
  });
});

describe("Admin > Analytics", () => {
  it("shows awards given, challenges completed and claims waiting", async () => {
    const maya = person("maya.cohen@example.com").id;
    const noa = person("noa.shapiro@example.com").id;
    await ctx.store.setRole(maya, "admin");
    const award = await ctx.store.saveAward(null, { name: "Star", emoji: "", description: "", points: 0, budgetCount: null, period: "monthly", active: true });
    await ctx.store.giveAward({ awardId: award, giverId: maya, recipientId: noa, message: "Thanks", requestKey: "analytics-key-1", timeZone: "Asia/Hebron" });
    const c = await ctx.store.saveChallenge(null, { title: "Steps", description: "", evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 5, announce: false, postCompletions: false });
    await ctx.store.setChallengeStatus(c, "live");
    const one = await ctx.store.submitChallengeClaim({ challengeId: c, personId: noa, note: "", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: "analytics-key-2" });
    await ctx.store.submitChallengeClaim({ challengeId: c, personId: noa, note: "", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: "analytics-key-3" });
    await ctx.store.reviewChallengeClaim({ claimId: one.claim.id, adminPersonId: maya, decision: "approve", note: null, actor: "maya" });
    const html = plainNumbers(renderToStaticMarkup(await AnalyticsPage({ searchParams: Promise.resolve({ range: "4w" }) })));
    const tile = (label: string) => new RegExp(`${label}</[^>]+>\\s*<[^>]+>([0-9,]+)<`).exec(html)?.[1];
    expect(tile("Awards given")).toBe("1");
    expect(tile("Challenges completed")).toBe("1");
    expect(tile("Claims waiting")).toBe("1");
  });
});
