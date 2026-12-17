import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: new FakeSlackClient() }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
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

const { default: TemplatesPage } = await import("@/app/admin/templates/page");
const { default: OldValuesPage } = await import("@/app/admin/values/page");
const { default: AnalyticsPage } = await import("@/app/admin/page");
const { GET: exportCsv } = await import("@/app/admin/export/route");

const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
/** Visible text only (no tags or attributes). */
const visible = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/<!-- -->/g, "");

beforeEach(() => {
  ctx.store = new MemoryStore();
  ctx.user = ADMIN;
});

describe("Admin > Message templates page (retired: templates are kudos types now)", () => {
  it("/admin/templates and old /admin/values links land on Admin > Recognition > Kudos types", () => {
    expect(() => TemplatesPage()).toThrow("REDIRECT:/admin/recognition/kudos-types");
    expect(() => OldValuesPage()).toThrow("REDIRECT:/admin/recognition/kudos-types");
  });
});

describe("Admin > Analytics: Kudos types used (was Templates used)", () => {
  const NOW = new Date("2026-11-15T10:00:00Z");
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
  });
  afterEach(() => vi.useRealTimers());
  const page = async () => visible(renderToStaticMarkup(await AnalyticsPage({ searchParams: Promise.resolve({ range: "12m" }) })));

  it("counts kudos per type (old kudos through the template their type replaced) and 'No type'", async () => {
    // The fake history: older kudos have an old template, the last four weeks a kudos type.
    expect(ctx.store.kudos.some((k) => k.templateId && !k.typeId)).toBe(true);
    expect(ctx.store.kudos.some((k) => k.typeId && !k.templateId)).toBe(true);
    const text = await page();
    expect(text).toContain("Kudos types used");
    expect(text).toContain("No type");
    expect(text).toContain("Teamwork");
    expect(text).not.toMatch(/Templates used|Written from scratch|By value|No value picked/);
  });

  it("is hidden when no kudos in the range has a type", async () => {
    for (const k of ctx.store.kudos) {
      k.templateId = null;
      k.typeId = null;
    }
    const text = await page();
    expect(text).not.toContain("Kudos types used");
    expect(text).not.toContain("No type");
    expect(text).toContain("Participation");
  });

  it("the CSV's template column is now type (same place), with the type's title", async () => {
    const csv = await (await exportCsv(new Request("http://localhost/admin/export?range=12m"))).text();
    const [header, ...rows] = csv.trim().split("\r\n");
    expect(header).toBe("created_at_utc,local_date,giver,giver_email,recipients,recipient_emails,type,message,source");
    expect(rows.some((r) => r.includes(",Teamwork,"))).toBe(true);
    // A picture card too (recent fake kudos use some).
    expect(rows.some((r) => [",Above and beyond,", ",Team spirit,", ",Helping hand,"].some((title) => r.includes(title)))).toBe(true);
  });
});
