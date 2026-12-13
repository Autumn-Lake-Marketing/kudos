import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { DEFAULT_TEMPLATES } from "@/lib/domain/default-templates";
import { TEMPLATES_HELP, checkTemplateForm, templateSaveError } from "@/lib/kudos/templates";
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

describe("checkTemplateForm (admin validation)", () => {
  it("accepts a label, optional emoji, a multi-line message and an order; trims ends, keeps line breaks (CRLF → LF)", () => {
    expect(checkTemplateForm({ ...good, name: "  Curiosity ", templateText: "  Line one\r\n\r\nLine two  " })).toEqual({
      ok: true,
      input: { name: "Curiosity", emoji: "🔎", templateText: "Line one\n\nLine two", sortOrder: 6, isActive: true },
    });
    expect(checkTemplateForm({ ...good, emoji: "", sortOrder: "" })).toMatchObject({ ok: true, input: { emoji: "", sortOrder: 0 } });
  });

  it("label: required, 1–40 characters (an emoji counts as one)", () => {
    expect(checkTemplateForm({ ...good, name: "   " })).toEqual({ ok: false, message: "Give the template a label (it's the button text)." });
    expect(checkTemplateForm({ ...good, name: "x".repeat(40) }).ok).toBe(true);
    expect(checkTemplateForm({ ...good, name: "🎉".repeat(40) }).ok).toBe(true);
    expect(checkTemplateForm({ ...good, name: "x".repeat(41) })).toEqual({ ok: false, message: "Keep the label to 40 characters or fewer." });
  });

  it("message: required, up to 1,000 characters (so it always fits Slack's message box)", () => {
    expect(checkTemplateForm({ ...good, templateText: " \n " })).toEqual({ ok: false, message: "Write the message the button fills in." });
    expect(checkTemplateForm({ ...good, templateText: "y".repeat(1000) }).ok).toBe(true);
    expect(checkTemplateForm({ ...good, templateText: "y".repeat(1001) })).toEqual({ ok: false, message: "Keep the message to 1,000 characters or fewer." });
  });

  it("emoji: optional, short; order: a whole number 0–999", () => {
    expect(checkTemplateForm({ ...good, emoji: "x".repeat(17) })).toEqual({ ok: false, message: "Use a single emoji." });
    for (const sortOrder of ["-1", "1000", "2.5", "abc"]) {
      expect(checkTemplateForm({ ...good, sortOrder }), sortOrder).toEqual({ ok: false, message: "Use an order number from 0 to 999." });
    }
  });

  it("a label used twice gets a plain message", () => {
    expect(templateSaveError(new Error('duplicate key value violates unique constraint "values_name_lower_key"'), "Teamwork")).toBe(
      "There's already a template called “Teamwork”. Pick another label.",
    );
    expect(templateSaveError(new Error("boom"), "X")).toBe("Couldn't save: boom");
  });
});

describe("template actions", () => {
  it("adds, edits and deletes a template", async () => {
    expect(await actions.saveTemplateAction(null, form(goodForm))).toEqual({ ok: true, message: "Added “Curiosity”." });
    const added = ctx.store.values.find((t) => t.name === "Curiosity")!;
    expect(added).toMatchObject({ emoji: "🔎", templateText: "Thanks for asking why about ___.", sortOrder: 6, isActive: true });

    expect(await actions.saveTemplateAction(null, form({ id: added.id, name: "Curious", emoji: "", templateText: "New\r\ntext", sortOrder: "2" }))).toEqual({
      ok: true,
      message: "Saved.",
    });
    expect(ctx.store.values.find((t) => t.id === added.id)).toMatchObject({ name: "Curious", templateText: "New\ntext", sortOrder: 2, isActive: false });

    expect(await actions.deleteTemplateAction(null, form({ id: added.id }))).toEqual({ ok: true, message: "Deleted." });
    expect(ctx.store.values.some((t) => t.id === added.id)).toBe(false);
    expect(await actions.deleteTemplateAction(null, form({ id: added.id }))).toEqual({ ok: false, message: "That template was already deleted." });
  });

  it("refuses bad input and a label that's taken, saving nothing", async () => {
    const before = JSON.stringify(ctx.store.values);
    expect(await actions.saveTemplateAction(null, form({ ...goodForm, templateText: "" }))).toMatchObject({ ok: false });
    expect(await actions.saveTemplateAction(null, form({ ...goodForm, name: "x".repeat(41) }))).toMatchObject({ ok: false });
    expect(await actions.saveTemplateAction(null, form({ ...goodForm, name: "teamwork" }))).toEqual({
      ok: false,
      message: "There's already a template called “teamwork”. Pick another label.",
    });
    expect(await actions.deleteTemplateAction(null, form({}))).toEqual({ ok: false, message: "Missing template." });
    expect(JSON.stringify(ctx.store.values)).toBe(before);
  });

  it("deleting a template keeps the kudos sent from it (they lose the link)", async () => {
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    const teamwork = DEFAULT_TEMPLATES[0]!;
    const sent = ctx.store.kudos.filter((k) => k.templateId === teamwork.id).map((k) => k.id);
    expect(sent.length).toBeGreaterThan(0);
    const total = ctx.store.kudos.length;
    await actions.deleteTemplateAction(null, form({ id: teamwork.id }));
    expect(ctx.store.kudos).toHaveLength(total);
    for (const id of sent) expect(ctx.store.kudos.find((k) => k.id === id)!.templateId).toBeNull();
  });

  it.each([
    ["saveTemplateAction", () => actions.saveTemplateAction(null, form(goodForm))],
    ["deleteTemplateAction", () => actions.deleteTemplateAction(null, form({ id: DEFAULT_TEMPLATES[0]!.id }))],
  ])("%s is admins only", async (_name, call) => {
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
    const before = JSON.stringify(ctx.store.values);
    await expect(call()).rejects.toThrow(/not_allowlisted/);
    expect(JSON.stringify(ctx.store.values)).toBe(before);
  });
});

describe("Admin > Message templates page", () => {
  it("is titled Message templates, explains the buttons in plain words, and never says value", async () => {
    const html = renderToStaticMarkup(await TemplatesPage());
    expect(html).toContain("<h1>Message templates</h1>");
    expect(html).toContain(TEMPLATES_HELP);
    expect(TEMPLATES_HELP).toBe("These appear as buttons when someone gives kudos. Clicking one fills in the message, which they can edit.");
    expect(visible(html)).not.toMatch(/\bvalues?\b/i);
  });

  it("shows each template's label, emoji, message, order and on/off, plus delete and add", async () => {
    ctx.store.values[1]!.isActive = false;
    const html = renderToStaticMarkup(await TemplatesPage());
    for (const t of DEFAULT_TEMPLATES) {
      expect(html).toContain(`value="${t.name}"`);
      expect(html).toContain(`>${t.templateText.replace(/'/g, "&#x27;")}</textarea>`);
      expect(html).toContain(`Delete “${t.name}”`);
    }
    expect(html).toMatch(/<input required="" maxLength="40"[^>]*name="name"/);
    expect(html).toMatch(/<textarea name="templateText"[^>]*required[^>]*maxLength="1000"/);
    expect(html).toContain('name="sortOrder"');
    expect(html).toContain("Show as a button in Slack");
    expect(html).toContain("Add a template");
    expect(html.match(/class="card inactive"/g)).toHaveLength(1);
    // The preview chip is the button text as Slack shows it.
    expect(html).toContain('<span class="template-chip">🤝 Teamwork</span>');
  });

  it("says so when there are no templates", async () => {
    ctx.store.values = [];
    expect(visible(renderToStaticMarkup(await TemplatesPage()))).toContain("No templates yet, so the Slack form has no template buttons.");
  });

  it("is admins only", async () => {
    ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
    await expect(TemplatesPage()).rejects.toThrow(/REDIRECT:\/not-allowed/);
  });

  it("old /admin/values links land on /admin/templates", () => {
    expect(() => OldValuesPage()).toThrow("REDIRECT:/admin/templates");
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
