/**
 * Display (step 7): approved visitors' notes on the recipient's Feedback page ("Notes from
 * visitors") and in everyone's Home feed, marked as from a visitor, never with the email or
 * before approval; kudos from a QR code say so; Admin > Analytics counts QR recognitions by mode
 * (kudos from teammates' codes and visitor notes shared in the range, notes waiting now).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { mergeFeed } from "@/lib/home/feed";
import { newQrToken } from "@/lib/qr/token";
import { buildFakeData } from "@/lib/seed/fake-data";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getAdminDeps: async () => ({ store: ctx.store }), getPointsWriter: async () => ctx.store, getNotificationSlack: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { default: FeedbackPage } = await import("@/app/feedback/page");
const { default: HomePage } = await import("@/app/page");
const { default: AnalyticsPage } = await import("@/app/admin/page");

const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const OMAR = "omar.haddad@example.com";
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
let n = 0;

async function note(status: "approve" | "reject" | null, message: string, mode: "external" | "internal" = "external") {
  const codeId = await ctx.store.saveQrCode(null, { label: "Desk", mode, moderated: true, scope: "everyone", groupIds: [], personIds: [], headline: null, prompt: null, active: true, token: newQrToken() });
  const sent = await ctx.store.submitQr({
    codeId,
    mode,
    requestKey: `display-key-${(n += 1).toString().padStart(8, "0")}`,
    clientHash: "display-hash-00000001",
    recipientIds: [person(MAYA).id],
    message,
    ...(mode === "external" ? { name: "Dana Visitor", org: "Acme Travel", email: "dana@example.com" } : { giverId: person(NOA).id }),
    timeZone: "Asia/Hebron",
  });
  if (sent.kind !== "recognition") throw new Error("expected a note");
  if (status) await ctx.store.moderateQr({ recognitionId: sent.recognition.id, adminPersonId: person(OMAR).id, decision: status, note: null, actor: OMAR, timeZone: "Asia/Hebron" });
  return sent.recognition;
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  ctx.store.giving.set(person(OMAR).id, { personId: person(OMAR).id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
  ctx.user = as(MAYA);
});

describe("visitors' notes on Feedback and Home", () => {
  it("the recipient's Feedback shows approved visitor notes (marked, no email); never waiting or rejected ones", async () => {
    await note("approve", "Maya found our lost luggage!");
    await note(null, "Still waiting for review");
    await note("reject", "Rejected one");
    const page = await html(FeedbackPage());
    expect(page).toContain("Notes from visitors");
    expect(page).toContain("Maya found our lost luggage!");
    expect(page).toMatch(/<strong>Dana Visitor<\/strong><span class="muted"> from Acme Travel<\/span>/);
    expect(page).toContain('<span class="pill">Visitor</span>');
    expect(page).not.toContain("Still waiting for review");
    expect(page).not.toContain("Rejected one");
    expect(page).not.toContain("dana@example.com");
    ctx.user = as(NOA);
    expect(await html(FeedbackPage())).not.toContain("Notes from visitors");
  });

  it("everyone's Home feed mixes them in (escaped by React); an approved teammate's note is their kudos 'from a QR code'", async () => {
    await note("approve", "<script>alert(1)</script> thanks!");
    await note("approve", "Great cover", "internal");
    ctx.user = as(NOA);
    const home = await html(HomePage());
    expect(home).toContain("&lt;script&gt;alert(1)&lt;/script&gt; thanks!");
    expect(home).not.toContain("<script>alert(1)");
    expect(home).toMatch(/Dana Visitor<\/strong>/);
    expect(home).toContain("from a QR code");
  });

  it("mergeFeed(): a visitor note by when it was shared", () => {
    const at = (iso: string) => new Date(iso);
    const merged = mergeFeed([{ id: "k1", createdAt: at("2026-12-01T10:00:00Z") }], [{ id: "a1", createdAt: at("2026-12-03T10:00:00Z") }], [{ id: "v1", sharedAt: at("2026-12-02T10:00:00Z") }]);
    expect(merged.map((e) => `${e.kind}:${e.item.id}`)).toEqual(["award:a1", "visitor:v1", "kudos:k1"]);
  });
});

describe("Analytics", () => {
  it("counts QR recognitions by mode: kudos from teammates' codes, visitor notes shared, QR notes waiting", async () => {
    await note("approve", "One");
    await note("approve", "Two");
    await note(null, "Three");
    await note("approve", "Four", "internal");
    ctx.user = as(ADMIN_EMAILS[0]!);
    const page = await html(AnalyticsPage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain('<p class="stat-label">QR kudos</p><p class="stat-value">1</p>');
    expect(page).toContain('<p class="stat-label">Visitor notes shared</p><p class="stat-value">2</p>');
    expect(page).toContain('<p class="stat-label">QR notes waiting</p><p class="stat-value">1</p>');
  });
});
