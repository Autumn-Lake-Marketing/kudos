import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { DEFAULT_TEMPLATES } from "@/lib/domain/default-templates";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: new FakeSlackClient() }),
  getUserStore: async () => ctx.store,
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

const actions = await import("@/app/admin/actions");
const { default: TemplatesPage } = await import("@/app/admin/templates/page");
const { default: OldValuesPage } = await import("@/app/admin/values/page");
const { default: AnalyticsPage } = await import("@/app/admin/page");
const { GET: exportCsv } = await import("@/app/admin/export/route");

const ADMIN: SessionUser = { id: "u-admin", email: ADMIN_EMAILS[0]!, emailVerified: true };
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const good = { name: "Curiosity", emoji: "🔎", templateText: "Thanks for asking why about ___.", sortOrder: "6", isActive: true };
/** The same as the admin form posts it (a checked box sends "on"). */
const goodForm = { ...good, isActive: "on" };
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

describe("Admin > Analytics: Templates used", () => {
  const NOW = new Date("2026-11-15T10:00:00Z");
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), NOW, { kudosChannelId: "C0KUDOS" });
  });
  afterEach(() => vi.useRealTimers());
  const page = async () => visible(renderToStaticMarkup(await AnalyticsPage({ searchParams: Promise.resolve({ range: "12m" }) })));

  it("counts kudos per template and 'Written from scratch'", async () => {
    const text = await page();
    expect(text).toContain("Templates used");
    expect(text).toContain("Written from scratch");
    expect(text).toContain("Teamwork");
    expect(text).not.toMatch(/By value|No value picked/);
  });

  it("is hidden when no kudos in the range used a template", async () => {
    for (const k of ctx.store.kudos) k.templateId = null;
    const text = await page();
    expect(text).not.toContain("Templates used");
    expect(text).not.toContain("Written from scratch");
    expect(text).toContain("Participation");
  });

  it("the CSV has a template column with the label", async () => {
    const csv = await (await exportCsv(new Request("http://localhost/admin/export?range=12m"))).text();
    const [header, ...rows] = csv.trim().split("\r\n");
    expect(header).toBe("created_at_utc,local_date,giver,giver_email,recipients,recipient_emails,template,message,source");
    expect(rows.some((r) => r.includes(",Teamwork,"))).toBe(true);
  });
});
