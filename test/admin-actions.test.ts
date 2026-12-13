import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { FakeSlackClient } from "@/lib/slack/fake-client";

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
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const actions = await import("@/app/admin/actions");

function form(fields: Record<string, string> = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

const calls: [string, () => Promise<unknown>][] = [
  ["saveTemplateAction", () => actions.saveTemplateAction(null, form({ name: "Sneaky", emoji: "x", templateText: "hi" }))],
  ["deleteTemplateAction", () => actions.deleteTemplateAction(null, form({ id: "00000000-0000-4000-8000-000000000001" }))],
  ["savePersonDatesAction", () => actions.savePersonDatesAction(null, form({ personId: "p1", birthday: "01-01" }))],
  ["importCelebrationsAction", () => actions.importCelebrationsAction(null, form())],
  ["syncSlackUsersAction", () => actions.syncSlackUsersAction(null, form())],
  ["saveSettingsAction", () => actions.saveSettingsAction(null, form({ kudosChannelId: "C0HACKED1" }))],
  ["runRecapAction", () => actions.runRecapAction(null, form())],
  ["runCelebrationsAction", () => actions.runCelebrationsAction(null, form())],
];

describe("admin server actions", () => {
  beforeEach(() => {
    ctx.store = new MemoryStore();
    ctx.store.settings.kudosChannelId = "C0KUDOS";
    ctx.slack = new FakeSlackClient([{ id: "U0NEW", profile: { email: "new@example.com", real_name: "New Person" } }]);
  });

  for (const [name, call] of calls) {
    it(`${name} refuses a signed-in, non-allowlisted email and changes nothing`, async () => {
      ctx.user = { id: "u1", email: "maya.cohen@example.com", emailVerified: true };
      const before = JSON.stringify(ctx.store);
      await expect(call()).rejects.toThrow(/not_allowlisted/);
      expect(JSON.stringify(ctx.store)).toBe(before);
      expect(ctx.slack.posted).toHaveLength(0);
    });

    it(`${name} refuses signed-out callers`, async () => {
      ctx.user = null;
      await expect(call()).rejects.toThrow(/signed_out/);
    });
  }

  it("runs for an allowlisted admin", async () => {
    ctx.user = { id: "u2", email: ADMIN_EMAILS[0]!, emailVerified: true };
    expect(await actions.saveSettingsAction(null, form({ kudosChannelId: "C0NEWCHAN1", weeklyRecapEnabled: "on" }))).toMatchObject({ ok: true });
    expect(ctx.store.settings).toMatchObject({ kudosChannelId: "C0NEWCHAN1", weeklyRecapEnabled: true, celebrationsEnabled: false });
    expect(await actions.syncSlackUsersAction(null, form())).toMatchObject({ ok: true });
    expect(ctx.store.people).toHaveLength(1);
    const recap = await actions.runRecapAction(null, form({ asOf: "2026-11-15" }));
    expect(recap).toMatchObject({ ok: true, preview: expect.stringContaining("Weekly recognition recap") });
    expect(ctx.slack.posted).toHaveLength(1);
  });

  it("validates input for admins", async () => {
    ctx.user = { id: "u2", email: ADMIN_EMAILS[0]!, emailVerified: true };
    expect(await actions.saveSettingsAction(null, form({ kudosChannelId: "#kudos" }))).toMatchObject({ ok: false });
    expect(await actions.runRecapAction(null, form({ asOf: "2026-02-30" }))).toMatchObject({ ok: false });
    expect(await actions.saveTemplateAction(null, form({ name: "" }))).toMatchObject({ ok: false });
    expect(await actions.saveTemplateAction(null, form({ name: "Ok", templateText: "" }))).toMatchObject({ ok: false });
  });
});
