/**
 * Admin > Settings > Branding (step 3): every admin sees it with a live preview; the save action
 * normalizes the colours, checks the logo by its bytes (PNG / JPEG / WebP up to 1 MB, never SVG,
 * whatever the file claims), uploads it under a new name with the sniffed type, removes the old
 * one, and is refused for members.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { isLogoPath } from "@/lib/qr/logo";
import { buildFakeData } from "@/lib/seed/fake-data";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getAdminDeps: async () => ({ store: ctx.store }), getPointsWriter: async () => ctx.store, getNotificationSlack: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { default: BrandingPage } = await import("@/app/admin/settings/branding/page");
const { saveBrandingAction } = await import("@/app/admin/settings/branding/actions");

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const DANIEL = "daniel.levi@example.com";
const MAYA = "maya.cohen@example.com";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
const form = (fields: Record<string, string>, logo?: { bytes: Uint8Array; name: string; type: string }) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (logo) fd.append("logo", new File([logo.bytes as Uint8Array<ArrayBuffer>], logo.name, { type: logo.type }));
  return fd;
};

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  const daniel = ctx.store.people.find((p) => p.email === DANIEL)!;
  ctx.store.giving.set(daniel.id, { personId: daniel.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
  ctx.user = as(DANIEL);
});

describe("Branding", () => {
  it("a regular admin sees the form and the live preview, with the defaults", async () => {
    const page = renderToStaticMarkup(await BrandingPage());
    expect(page).toContain("<h1>Branding</h1>");
    expect(page).toContain('name="brandPrimary"');
    expect(page).toContain('name="logo"');
    expect(page).toContain('aria-label="Preview"');
    expect(page).toContain("Kudos");
    expect(page).toContain("Good contrast");
  });

  it("a light primary colour gets the contrast warning", async () => {
    await ctx.store.updateSettings({ brandPrimary: "#ffeb3b" });
    expect(renderToStaticMarkup(await BrandingPage())).toContain("printed in near-black instead");
  });

  it("saves the name and colours (normalized), and a PNG logo under a new name with its sniffed type", async () => {
    const result = await saveBrandingAction(null, form({ brandName: " Acme  Hotel ", brandPrimary: "#1A237E", brandAccent: "f5b72f" }, { bytes: PNG, name: "logo.png", type: "image/png" }));
    expect(result).toEqual({ ok: true, message: "Saved. QR pages and new downloads use it now." });
    const s = await ctx.store.getSettings();
    expect(s).toMatchObject({ brandName: "Acme Hotel", brandPrimary: "#1a237e", brandAccent: "#f5b72f" });
    expect(isLogoPath(s.brandLogoPath!)).toBe(true);
    expect(s.brandLogoPath!.endsWith(".png")).toBe(true);
    expect(ctx.store.brandLogos.get(s.brandLogoPath!)?.contentType).toBe("image/png");
    // A new logo replaces the old file; "Remove the logo" clears it.
    const first = s.brandLogoPath!;
    await saveBrandingAction(null, form({ brandName: "Acme Hotel", brandPrimary: "", brandAccent: "" }, { bytes: PNG, name: "logo2.png", type: "image/png" }));
    const second = (await ctx.store.getSettings()).brandLogoPath!;
    expect(second).not.toBe(first);
    expect(ctx.store.brandLogos.has(first)).toBe(false);
    await saveBrandingAction(null, form({ brandName: "Acme Hotel", brandPrimary: "", brandAccent: "", removeLogo: "on" }));
    expect((await ctx.store.getSettings()).brandLogoPath).toBeNull();
    expect(ctx.store.brandLogos.size).toBe(0);
  });

  it("refuses an SVG (even named .png), a bad colour, and members", async () => {
    expect(await saveBrandingAction(null, form({ brandName: "", brandPrimary: "", brandAccent: "" }, { bytes: SVG, name: "logo.png", type: "image/png" }))).toEqual({ ok: false, message: "The logo must be a PNG, JPG or WebP image." });
    expect(await saveBrandingAction(null, form({ brandName: "", brandPrimary: "blue", brandAccent: "" }))).toEqual({ ok: false, message: "The primary colour must look like #5b45c9." });
    expect(ctx.store.brandLogos.size).toBe(0);
    expect((await ctx.store.getSettings()).brandPrimary).toBeNull();
    ctx.user = as(MAYA);
    await expect(saveBrandingAction(null, form({ brandName: "Hacked", brandPrimary: "", brandAccent: "" }))).rejects.toThrow(/Admin access required/);
    await expect(BrandingPage()).rejects.toThrow("REDIRECT:/not-allowed");
    ctx.user = as(PLACEHOLDER_OWNER_EMAILS[0]!);
    expect((await saveBrandingAction(null, form({ brandName: "Owner brand", brandPrimary: "", brandAccent: "" })))?.ok).toBe(true);
  });
});
