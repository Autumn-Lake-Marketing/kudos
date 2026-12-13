import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";

/**
 * F14: a fresh setup without the Slack app (no SLACK_BOT_TOKEN) can still save message templates,
 * settings, prizes and giving. The real getAdminDeps() runs here; only Supabase is replaced
 * (every SupabaseStore is one in-memory store), so nothing talks to Slack or a database.
 */
const ctx = vi.hoisted(() => ({ store: null as unknown as MemoryStore, adminEmail: "" }));

vi.mock("@/lib/supabase/server", () => ({
  createUserSupabase: async () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: "6f1c2a9e-1111-4b2b-9c3d-000000000001",
            email: ctx.adminEmail,
            email_confirmed_at: "2026-11-01T08:00:00Z",
            app_metadata: { provider: "slack_oidc", providers: ["slack_oidc"] },
            identities: [
              {
                id: "U0OWNER",
                provider: "slack_oidc",
                identity_data: { sub: "U0OWNER", email: ctx.adminEmail, email_verified: true, custom_claims: { "https://slack.com/team_id": "T0KUDOS" } },
              },
            ],
          },
        },
        error: null,
      }),
    },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("@/lib/data/supabase-store", () => ({
  SupabaseStore: class {
    constructor() {
      return ctx.store;
    }
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
ctx.adminEmail = ADMIN_EMAILS[0]!;

const admin = await import("@/app/admin/actions");
const points = await import("@/app/admin/points-actions");
const { getAdminDeps } = await import("@/lib/data");

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  // The owner signs in with Slack: on the team, in our workspace (set here, since there's no bot token).
  const teammate = ctx.store.people.find((p) => p.isActive && !p.isBot && !p.isGuest)!;
  ctx.store.people.push({ ...teammate, id: "owner-person", email: ADMIN_EMAILS[0]!, slackUserId: "U0OWNER", displayName: "Owner", realName: "Owner", slackTeamId: "T0KUDOS" });
  vi.stubEnv("KUDOS_SLACK_TEAM_ID", "T0KUDOS");
  vi.stubEnv("SLACK_BOT_TOKEN", "");
  vi.stubEnv("KUDOS_DEMO_MODE", "");
  vi.stubEnv("KUDOS_OPEN_ACCESS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("F14: admin actions without SLACK_BOT_TOKEN", () => {
  it("getAdminDeps() doesn't need the token until Slack is actually used", async () => {
    const deps = await getAdminDeps();
    expect(deps.store).toBe(ctx.store);
    expect(() => deps.slack).toThrow(/Missing environment variable SLACK_BOT_TOKEN/);
  });

  it("saving and deleting a message template works", async () => {
    expect(await admin.saveTemplateAction(null, form({ name: "Curiosity", emoji: "🔎", templateText: "Thanks for asking why about ___.", sortOrder: "6", isActive: "on" }))).toEqual({
      ok: true,
      message: "Added “Curiosity”.",
    });
    const added = ctx.store.values.find((v) => v.name === "Curiosity")!;
    expect(added.templateText).toBe("Thanks for asking why about ___.");
    expect(await admin.deleteTemplateAction(null, form({ id: added.id }))).toEqual({ ok: true, message: "Deleted." });
    expect(ctx.store.values.some((v) => v.name === "Curiosity")).toBe(false);
  });

  it("saving settings works", async () => {
    expect(await admin.saveSettingsAction(null, form({ kudosChannelId: "C0NEWCHAN1", weeklyRecapEnabled: "on" }))).toEqual({ ok: true, message: "Settings saved." });
    expect(ctx.store.settings.kudosChannelId).toBe("C0NEWCHAN1");
  });

  it("saving a prize works (a new one opens its page)", async () => {
    await expect(
      points.savePrizeAction(null, form({ type: "custom", category: "experiences", name: "Team lunch", description: "Lunch on us", pointCost: "100", isPublished: "on" })),
    ).rejects.toThrow(/^REDIRECT:\/admin\/prizes\/[0-9a-f-]{36}\?saved=1$/);
    expect(ctx.store.prizes.some((p) => p.name === "Team lunch")).toBe(true);
  });

  it("saving someone's giving works", async () => {
    const person = ctx.store.people.find((p) => p.isActive && !p.isBot)!;
    expect(await points.savePersonGivingAction(null, form({ personId: person.id, canGive: "on", allowance: "40" }))).toMatchObject({ ok: true });
    expect((await ctx.store.getPersonGiving(person.id))?.allowance).toBe(40);
  });

  it("the Slack sync says the token is missing instead of crashing", async () => {
    expect(await admin.syncSlackUsersAction(null, form({}))).toMatchObject({ ok: false, message: expect.stringMatching(/SLACK_BOT_TOKEN/) });
  });
});
