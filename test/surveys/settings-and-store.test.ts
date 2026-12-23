/**
 * Step 9: Admin → Settings → Surveys (on / off, the anonymity threshold of 3 or more, the channel),
 * and SupabaseStore's survey calls against the PostgREST fake (the mapping, the reward sent only
 * when given, and a database error that never carries an answer into a log or a message).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import type { KudosRole } from "@/lib/domain/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";
import type { SurveyInput } from "@/lib/surveys/rules";
import { FakeSupabase } from "../fake-supabase";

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

const { default: SettingsPage } = await import("@/app/admin/settings/page");
const { saveSurveySettingsAction } = await import("@/app/admin/actions");

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
};

describe("Admin → Settings → Surveys", () => {
  beforeEach(async () => {
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    ctx.slack = new FakeSlackClient([], [{ id: "C0KUDOS", name: "kudos" }, { id: "C0SURVEY", name: "surveys" }]);
    const daniel = ctx.store.people.find((p) => p.email === "daniel.levi@example.com")!;
    await ctx.store.setRole(daniel.id, "admin" as KudosRole);
    ctx.user = as("daniel.levi@example.com");
  });

  it("any admin sees and saves it: on / off, the threshold and the channel", async () => {
    const page = renderToStaticMarkup(await SettingsPage());
    expect(page).toContain("<h2>Surveys</h2>");
    expect(page).toContain('name="surveyMinResponses"');
    expect(page).toContain('min="3"');
    expect(page).toContain("#surveys");
    expect(await saveSurveySettingsAction(null, form({ surveyMinResponses: "5", surveysChannelId: "C0SURVEY" }))).toEqual({ ok: true, message: "Survey settings saved." });
    expect(ctx.store.settings).toMatchObject({ surveysEnabled: false, surveyMinResponses: 5, surveysChannelId: "C0SURVEY" });
    await saveSurveySettingsAction(null, form({ surveysEnabled: "on", surveyMinResponses: "3", surveysChannelId: "" }));
    expect(ctx.store.settings).toMatchObject({ surveysEnabled: true, surveyMinResponses: 3, surveysChannelId: null });
  });

  it("never below 3 (or a bad channel); members can't", async () => {
    for (const bad of ["2", "0", "-1", "3.5", "", "1001"]) {
      expect((await saveSurveySettingsAction(null, form({ surveysEnabled: "on", surveyMinResponses: bad })))!.ok).toBe(false);
    }
    expect((await saveSurveySettingsAction(null, form({ surveyMinResponses: "3", surveysChannelId: "general" })))!.message).toMatch(/doesn't look like a Slack channel/);
    expect(ctx.store.settings.surveyMinResponses).toBe(3);
    ctx.user = as("noa.shapiro@example.com");
    await expect(saveSurveySettingsAction(null, form({ surveyMinResponses: "4" }))).rejects.toThrow();
  });
});

describe("SupabaseStore surveys", () => {
  const SECRET = "an answer nobody should log";
  const make = () => {
    const db = new FakeSupabase();
    return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
  };
  const input: SurveyInput = {
    kind: "pulse", title: "Pulse", intro: "", anonymity: "anonymous", audience: "everyone", cadence: "monthly", cadenceDay: 3, onboardingDay: null, opensAt: null,
    closeAfterDays: 7, announce: false, questions: [{ type: "enps", prompt: "Recommend?", options: [], required: true, category: null }],
  };

  it("reads the surveys config (no row: a non-member sees surveys as off), and never a threshold below 3", async () => {
    const { db, store } = make();
    db.rpcs.set("kudos_surveys_config", () => []);
    expect(await store.getSurveysConfig()).toEqual({ surveysEnabled: false, minResponses: 3 });
    db.rpcs.set("kudos_surveys_config", () => [{ surveys_enabled: true, survey_min_responses: 5 }]);
    expect(await store.getSurveysConfig()).toEqual({ surveysEnabled: true, minResponses: 5 });
  });

  it("saves through kudos_save_survey, sending the reward only when it's given", async () => {
    const { db, store } = make();
    const sent: Record<string, unknown>[] = [];
    db.rpcs.set("kudos_save_survey", (args) => (sent.push(args.p as Record<string, unknown>), "s-1"));
    expect(await store.saveSurvey(null, input)).toBe("s-1");
    expect(sent[0]).not.toHaveProperty("rewardPoints");
    await store.saveSurvey("s-1", { ...input, rewardPoints: 20, questions: undefined });
    expect(sent[1]).toMatchObject({ rewardPoints: 20, cadence: "monthly", cadenceDay: 3 });
    expect(sent[1]).not.toHaveProperty("questions");
    db.rpcs.set("kudos_save_survey", () => {
      throw { message: "Only super admins can set a survey reward", code: "42501" };
    });
    await expect(store.saveSurvey(null, input)).rejects.toThrow(/Only super admins/);
  });

  it("submit: a rule is a PointsRuleError; any other database error is reported by code only (never its text)", async () => {
    const { db, store } = make();
    db.rpcs.set("kudos_submit_survey_response", (args) => ({ submitted: true, rewardPoints: args.p_key === "form-key-1234" ? 10 : 0 }));
    expect(await store.submitSurveyResponse({ roundId: "r", personId: "p", answers: { q: 1 }, requestKey: "form-key-1234" })).toEqual({ submitted: true, rewardPoints: 10 });
    expect(db.calls.at(-1)!.payload).toEqual({ p_round: "r", p_person: "p", p_answers: { q: 1 }, p_key: "form-key-1234" });
    db.rpcs.set("kudos_submit_survey_response", () => {
      throw { message: "Question 2 needs an answer", code: "P0001" };
    });
    await expect(store.submitSurveyResponse({ roundId: "r", personId: "p", answers: {}, requestKey: "form-key-1234" })).rejects.toBeInstanceOf(PointsRuleError);
    db.rpcs.set("kudos_submit_survey_response", () => {
      throw { message: `invalid input syntax: "${SECRET}"`, code: "22P02" };
    });
    const error = await store.submitSurveyResponse({ roundId: "r", personId: "p", answers: { q: SECRET }, requestKey: "form-key-1234" }).catch((e: Error) => e);
    expect((error as Error).message).toBe("submit survey failed (22P02)");
  });

  it("maps rounds, results and the settings columns", async () => {
    const { db, store } = make();
    db.table("kudos_survey_rounds").push({ id: "r1", survey_id: "s1", round_key: "2026-12", person_id: null, opens_at: "2026-12-01T06:00:00Z", closes_at: "2026-12-08T06:00:00Z", reminded_at: null, closed_at: null, created_at: "2026-12-01T06:00:00Z" });
    expect(await store.listSurveyRounds({ surveyIds: ["s1"], unclosed: true })).toEqual([
      { id: "r1", surveyId: "s1", roundKey: "2026-12", personId: null, opensAt: new Date("2026-12-01T06:00:00Z"), closesAt: new Date("2026-12-08T06:00:00Z"), remindedAt: null, closedAt: null, createdAt: new Date("2026-12-01T06:00:00Z") },
    ]);
    db.rpcs.set("kudos_survey_results", () => ({ locked: true, reason: "few", anonymity: "anonymous", responses: 2, minResponses: 3, closed: true }));
    expect(await store.surveyResults("r1")).toEqual({ locked: true, reason: "few", anonymity: "anonymous", responses: 2, minResponses: 3, closed: true });
    db.rpcs.set("kudos_survey_results", () => ({
      locked: false, anonymity: "attributed", responses: 1, minResponses: 3, closed: false,
      questions: [{ id: "q", position: 0, type: "enps", prompt: "R", options: [], answered: 1, distribution: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] }],
      people: [{ personId: "p", submittedAt: "2026-12-02T10:00:00Z", answers: { q: 9 } }],
    }));
    const r = await store.surveyResults("r1");
    expect(r.locked === false && r.people).toEqual([{ personId: "p", submittedAt: new Date("2026-12-02T10:00:00Z"), answers: { q: 9 } }]);
    db.table("settings").push({ id: true, last_surveys_date: null, point_options: [0] });
    expect(await store.claimRunMarker("lastSurveysDate", "2026-12-01")).toBe(true);
    expect(db.calls.at(-1)).toMatchObject({ table: "settings", action: "update", payload: { last_surveys_date: "2026-12-01" } });
    await store.updateSettings({ surveysEnabled: false, surveyMinResponses: 4, surveysChannelId: "C0SURVEY" }).catch(() => undefined);
    expect(db.calls.find((c) => c.action === "update" && (c.payload as Record<string, unknown>).surveys_enabled === false)!.payload).toEqual({ surveys_enabled: false, survey_min_responses: 4, surveys_channel_id: "C0SURVEY" });
  });
});
