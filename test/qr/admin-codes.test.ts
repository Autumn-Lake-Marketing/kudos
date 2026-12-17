/**
 * Admin > Recognition > QR codes (step 4): the list, add (a fresh 32-byte token), edit, rotate (the
 * old token stops resolving), turn off; the SVG and PNG downloads (admins only; brand frame, the
 * caption escaped, the logo, dark-on-light), the printable poster; members are refused.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getAdminDeps: async () => ({ store: ctx.store }), getPointsWriter: async () => ctx.store, getNotificationSlack: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "kudos.example.com" }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: ListPage } = await import("@/app/admin/recognition/qr-codes/page");
const { default: NewPage } = await import("@/app/admin/recognition/qr-codes/new/page");
const { default: DetailPage } = await import("@/app/admin/recognition/qr-codes/[id]/page");
const { default: PosterPage } = await import("@/app/admin/recognition/qr-codes/[id]/poster/page");
const { GET: svgRoute } = await import("@/app/admin/recognition/qr-codes/[id]/qr.svg/route");
const { GET: pngRoute } = await import("@/app/admin/recognition/qr-codes/[id]/qr.png/route");
const { saveQrCodeAction, rotateQrCodeAction, setQrCodeActiveAction } = await import("@/app/admin/recognition/qr-codes/actions");

const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const DANIEL = "daniel.levi@example.com";
const MAYA = "maya.cohen@example.com";
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page);
const form = (fields: [string, string][]) => {
  const fd = new FormData();
  for (const [k, v] of fields) fd.append(k, v);
  return fd;
};
const PNG_LOGO = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (id: string, file: string, q = "") => new Request(`https://kudos.example.com/admin/recognition/qr-codes/${id}/${file}${q}`);

async function addCode(fields: [string, string][] = []): Promise<string> {
  try {
    await saveQrCodeAction(null, form([["label", "Front desk"], ["mode", "external"], ["scope", "everyone"], ["active", "on"], ...fields]));
  } catch (error) {
    const m = /^REDIRECT:\/admin\/recognition\/qr-codes\/(.+)\?saved=1$/.exec((error as Error).message);
    if (m) return m[1]!;
    throw error;
  }
  throw new Error("expected a redirect");
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos.example.com");
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  const daniel = ctx.store.people.find((p) => p.email === DANIEL)!;
  ctx.store.giving.set(daniel.id, { personId: daniel.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
  ctx.user = as(DANIEL);
});
afterEach(() => vi.unstubAllEnvs());

describe("QR codes admin", () => {
  it("adds a code with a fresh token (made on the server) and who added it; the list and the page show it", async () => {
    const id = await addCode([["moderated", ""]]);
    const code = (await ctx.store.getQrCode(id))!;
    expect(code).toMatchObject({ label: "Front desk", mode: "external", moderated: true, scope: "everyone", active: true, createdBy: DANIEL });
    expect(code.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const list = await html(ListPage());
    expect(list).toContain("Front desk");
    expect(list).toContain("Visitors (moderated)");
    const page = await html(DetailPage({ ...params(id), searchParams: Promise.resolve({ saved: "1" }) }));
    expect(page).toContain(`https://kudos.example.com/q/${code.token}`);
    expect(page).toContain("Download PNG");
    expect(page).toContain("Print a poster");
    expect(await html(NewPage())).toContain("Who scans it");
  });

  it("edits scope and mode; a second code with a picked group; refusals come back as messages", async () => {
    const id = await addCode();
    const maya = ctx.store.people.find((p) => p.email === MAYA)!;
    expect(await saveQrCodeAction(null, form([["id", id], ["label", "Lobby"], ["mode", "internal"], ["scope", "people"], ["personIds", maya.id], ["active", "on"]]))).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getQrCode(id)).toMatchObject({ label: "Lobby", mode: "internal", moderated: false, scope: "people", personIds: [maya.id] });
    expect(await saveQrCodeAction(null, form([["id", id], ["label", "Lobby"], ["mode", "internal"], ["scope", "groups"], ["active", "on"]]))).toEqual({ ok: false, message: "Pick at least one group." });
  });

  it("rotate: a new token, the old one no longer resolves; turn off and on", async () => {
    const id = await addCode();
    const old = (await ctx.store.getQrCode(id))!.token;
    expect((await rotateQrCodeAction(null, form([["id", id]])))?.ok).toBe(true);
    const next = (await ctx.store.getQrCode(id))!.token;
    expect(next).not.toBe(old);
    expect(await ctx.store.getQrCodeByToken(old)).toBeNull();
    expect(await setQrCodeActiveAction(null, form([["id", id], ["active", "0"]]))).toEqual({ ok: true, message: "Turned off: scanning it now shows that it isn't active." });
    expect(await setQrCodeActiveAction(null, form([["id", id], ["active", "0"]]))).toEqual({ ok: true, message: "It was already off." });
  });

  it("members can't see or change codes, or download them", async () => {
    const id = await addCode();
    ctx.user = as(MAYA);
    await expect(ListPage()).rejects.toThrow("REDIRECT:/not-allowed");
    await expect(saveQrCodeAction(null, form([["label", "Mine"], ["mode", "external"], ["scope", "everyone"]]))).rejects.toThrow(/Admin access required/);
    await expect(rotateQrCodeAction(null, form([["id", id]]))).rejects.toThrow(/Admin access required/);
    expect((await svgRoute(req(id, "qr.svg"), params(id))).status).toBe(404);
    expect((await pngRoute(req(id, "qr.png"), params(id))).status).toBe(404);
    ctx.user = null;
    expect((await svgRoute(req(id, "qr.svg"), params(id))).status).toBe(404);
  });
});

describe("QR images and the poster", () => {
  it("SVG: the brand frame, the caption escaped, the logo, a download name; never cached", async () => {
    const id = await addCode();
    await ctx.store.uploadBrandLogo("logo/0d9a1f8e-1111-4222-8333-444455556666.png", new Blob([PNG_LOGO]), "image/png");
    await ctx.store.updateSettings({ brandName: `Tom & Jerry's <script>alert(1)</script>`, brandPrimary: "#1a237e", brandLogoPath: "logo/0d9a1f8e-1111-4222-8333-444455556666.png" });
    const res = await svgRoute(req(id, "qr.svg", "?download=1"), params(id));
    expect(res.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="kudos-qr-front-desk.svg"');
    const svg = await res.text();
    expect(svg).toContain('fill="#1a237e"');
    expect(svg).toContain("Tom &amp; Jerry&apos;s &lt;script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain(`href="data:image/png;base64,${PNG_LOGO.toString("base64")}"`);
  });

  it("a light primary prints near-black modules on white", async () => {
    const id = await addCode();
    await ctx.store.updateSettings({ brandPrimary: "#ffeb3b" });
    const svg = await (await svgRoute(req(id, "qr.svg"), params(id))).text();
    expect(svg).toMatch(/<path transform="translate\(80 80\) scale\(10\)" fill="#111111"/);
  });

  it("PNG: a real image, downloaded under the code's name", async () => {
    const id = await addCode();
    const res = await pngRoute(req(id, "qr.png"), params(id));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="kudos-qr-front-desk.png"');
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect(bytes.length).toBeGreaterThan(5000);
  });

  it("the poster: the brand, the default headline and prompt for the mode, the code, how to use it", async () => {
    const id = await addCode();
    await ctx.store.updateSettings({ brandName: "Acme Hotel" });
    const page = await html(PosterPage(params(id)));
    expect(page).toContain("Acme Hotel");
    expect(page).toContain("Thank someone on our team");
    expect(page).toContain(`/admin/recognition/qr-codes/${id}/qr.svg`);
    expect(page).toContain("No app or sign-in needed");
    expect(page).toContain("Print poster");
  });
});
