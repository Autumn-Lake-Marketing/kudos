import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { redirect } from "next/navigation";
import { resolveTitle } from "next/dist/lib/metadata/resolvers/resolve-title";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAILS } from "@/lib/auth/allowlist";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { ADMIN_TITLE, ROOT_TITLE, titleFrom } from "@/lib/meta/titles";
import { buildFakeData } from "@/lib/seed/fake-data";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getAdminDeps: async () => ({ store: ctx.store }),
  getPointsWriter: async () => ctx.store,
}));

const { metadata: rootLayout } = await import("@/app/layout");
const { metadata: adminLayout } = await import("@/app/admin/layout");
const { generateMetadata: adminPrizeTitle } = await import("@/app/admin/prizes/[id]/page");
const { generateMetadata: giftShelfTitle } = await import("@/app/admin/rewards/gift-shelf/[id]/page");
const { generateMetadata: rewardTitle } = await import("@/app/rewards/[id]/page");

const EN_DASH = "–";

describe("the title template", () => {
  it('is "Kudos – %s" with an en dash and spaces, and the home page default is just "Kudos"', () => {
    expect(rootLayout.title).toEqual({ default: "Kudos", template: `Kudos ${EN_DASH} %s` });
    expect(rootLayout.title).toBe(ROOT_TITLE);
    expect(ROOT_TITLE.template).not.toContain("-");
    // The root on its own (the home page sets nothing): just "Kudos".
    expect(resolveTitle(ROOT_TITLE, null).absolute).toBe("Kudos");
  });

  it('puts "Kudos – " in front of a page\'s own name (Next\'s own resolver)', () => {
    const root = resolveTitle(ROOT_TITLE, null);
    expect(resolveTitle("Rewards", root.template).absolute).toBe(`Kudos ${EN_DASH} Rewards`);
    expect(resolveTitle("Sign in", root.template).absolute).toBe(`Kudos ${EN_DASH} Sign in`);
  });

  it('admin pages read "Kudos – Admin · <Page>"; /admin itself spells out its prefix (same segment as the layout)', () => {
    expect(adminLayout.title).toBe(ADMIN_TITLE);
    const root = resolveTitle(ROOT_TITLE, null);
    const admin = resolveTitle(ADMIN_TITLE, root.template);
    expect(admin.absolute).toBe(`Kudos ${EN_DASH} Admin`);
    expect(resolveTitle("Approvals", admin.template).absolute).toBe(`Kudos ${EN_DASH} Admin · Approvals`);
    expect(resolveTitle("Page not found", admin.template).absolute).toBe(`Kudos ${EN_DASH} Admin · Page not found`);
    // A layout's template skips the page in its own folder, which gets the root's.
    expect(resolveTitle("Admin · Analytics", root.template).absolute).toBe(`Kudos ${EN_DASH} Admin · Analytics`);
  });
});

describe("titleFrom()", () => {
  it("uses the item's name, tidied, or the fallback when there's none", async () => {
    expect(await titleFrom("Prize", async () => "Extra PTO")).toEqual({ title: "Extra PTO" });
    expect(await titleFrom("Prize", async () => "  Team \n lunch  ")).toEqual({ title: "Team lunch" });
    expect(await titleFrom("Prize", async () => "   ")).toEqual({ title: "Prize" });
    expect(await titleFrom("Prize", async () => null)).toEqual({ title: "Prize" });
    expect(await titleFrom("Prize", async () => undefined)).toEqual({ title: "Prize" });
  });

  it("falls back when the read fails, but lets Next's own redirect through", async () => {
    expect(
      await titleFrom("Prize", async () => {
        throw new Error("database is down");
      }),
    ).toEqual({ title: "Prize" });
    await expect(titleFrom("Prize", async () => redirect("/login"))).rejects.toThrow("NEXT_REDIRECT");
  });
});

// ---- Every page has a title: a walk over src/app ----

const APP = path.join(import.meta.dirname, "..", "src", "app");
const rel = (file: string) => path.relative(APP, file).split(path.sep).join("/");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

const FILES = walk(APP);
const PAGES = FILES.filter((f) => /(^|\/)page\.(tsx|ts|jsx|js)$/.test(rel(f)));
const HOME = path.join(APP, "page.tsx");
const ROOT_LAYOUT = path.join(APP, "layout.tsx");
const source = (file: string) => readFileSync(file, "utf8");

/** The `{ … }` that starts at `open`. */
function objectAt(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  throw new Error("unbalanced braces");
}

/** Whether a page or layout sets its own title: `generateMetadata`, or `metadata` with a `title`. */
function setsTitle(file: string): boolean {
  if (!existsSync(file)) return false;
  const src = source(file);
  if (/export\s+(async\s+function|function|const)\s+generateMetadata\b/.test(src)) return true;
  const m = /export\s+const\s+metadata\b[^=]*=\s*\{/.exec(src);
  return m !== null && /(^|[\s{,])title\s*:/.test(objectAt(src, m.index + m[0].length - 1));
}

const layoutIn = (dir: string) => ["tsx", "ts", "jsx", "js"].map((x) => path.join(dir, `layout.${x}`)).find(existsSync) ?? null;

/** The page's title source: itself, or the nearest layout below the root that sets one (the root's default is the home page's "Kudos"). */
function titleSource(page: string): string | null {
  if (setsTitle(page)) return rel(page);
  for (let dir = path.dirname(page); dir !== APP && dir.startsWith(APP); dir = path.dirname(dir)) {
    const layout = layoutIn(dir);
    if (layout && setsTitle(layout)) return rel(layout);
  }
  return null;
}

/** The title strings a file spells out: `title: "…"` and the fallbacks given to the title readers. */
function titleStrings(file: string): string[] {
  const src = source(file);
  return [...src.matchAll(/\btitle:\s*"([^"]*)"/g), ...src.matchAll(/\b(?:title|adminTitle|memberTitle)From\(\s*"([^"]*)"/g)].map((m) => m[1]!);
}

describe("every page has a tab title", () => {
  it("finds the app's pages (so the checks below can't pass on nothing)", () => {
    expect(PAGES.length).toBeGreaterThanOrEqual(64);
    expect(PAGES).toContain(HOME);
    expect(PAGES).toContain(path.join(APP, "admin", "page.tsx"));
  });

  it("every page except the home page has a title source: its own metadata / generateMetadata, or the nearest layout", () => {
    const missing = PAGES.filter((p) => p !== HOME && titleSource(p) === null).map(rel);
    expect(missing).toEqual([]);
  });

  it("every page names itself (its own title, or a layout in its own folder, as a client page would need), not only a layout's default", () => {
    const generic = PAGES.filter((p) => p !== HOME && !setsTitle(p) && !setsTitle(layoutIn(path.dirname(p)) ?? "")).map(rel);
    expect(generic).toEqual([]);
  });

  it('the home page sets no title, so its tab is just "Kudos"', () => {
    expect(setsTitle(HOME)).toBe(false);
    expect(setsTitle(ROOT_LAYOUT)).toBe(true);
  });

  it('every 404 is titled ("Page not found") and keeps Next\'s own 404 view', () => {
    const notFound = path.join(APP, "not-found.tsx");
    expect(setsTitle(notFound)).toBe(true);
    expect(titleStrings(notFound)).toEqual(["Page not found"]);
    expect(source(notFound)).toContain('from "next/dist/client/components/builtin/not-found"');
  });

  it('titles give only the page\'s name: never the "Kudos – " prefix (the template adds it) and "Admin · " only where the admin template doesn\'t reach', () => {
    const adminDir = path.join(APP, "admin");
    const files = [...PAGES, ...FILES.filter((f) => /(^|\/)(layout|not-found)\.tsx$/.test(rel(f)) && f !== ROOT_LAYOUT)];
    for (const file of files) {
      for (const title of titleStrings(file)) {
        // "Kudos types" is a page; "Kudos", "Kudos – …" or "Kudos · …" would repeat the prefix.
        expect(title, rel(file)).not.toMatch(/^Kudos\s*([-\u2013\u2014·:|]|$)/);
        expect(title.trim(), rel(file)).not.toBe("");
        const ownAdminSegment = file === path.join(adminDir, "page.tsx");
        if (ownAdminSegment) expect(title, rel(file)).toMatch(/^Admin · \S/);
        else expect(title, rel(file)).not.toMatch(/^Admin\b/);
      }
    }
  });

  it("dynamic titles read names only through the gated readers (adminTitleFrom under /admin, memberTitleFrom elsewhere); public pages are static", () => {
    for (const page of PAGES.filter((p) => /generateMetadata/.test(source(p)))) {
      const src = source(page);
      const admin = rel(page).startsWith("admin/");
      expect(src, rel(page)).toContain(admin ? "adminTitleFrom(" : "memberTitleFrom(");
      expect(src, rel(page)).not.toMatch(admin ? /memberTitleFrom\(|\btitleFrom\(/ : /adminTitleFrom\(|\btitleFrom\(/);
    }
    for (const route of ["q/[token]", "login", "not-allowed"]) {
      const src = source(path.join(APP, route, "page.tsx"));
      expect(src, route).not.toMatch(/generateMetadata/);
      expect(setsTitle(path.join(APP, route, "page.tsx")), route).toBe(true);
    }
  });
});

// ---- Dynamic titles: names only for who may see the page ----

const OWNER: SessionUser = { id: "u-owner", email: ADMIN_EMAILS[0]!, emailVerified: true };
const MEMBER: SessionUser = { id: "u-member", email: "nobody.special@example.com", emailVerified: true };
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("dynamic titles", () => {
  beforeEach(() => {
    ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
    ctx.user = null;
  });

  const shopPrize = () => ctx.store.prizes.find((p) => p.isPublished && !p.isArchived && !p.stockHidden && p.type !== "premium_gift")!;
  /** The fake data has no premium gifts (the shelf is a migration): add one. */
  const premiumGift = () => {
    const gift = { ...shopPrize(), id: "gift-tumbler", name: "Test tumbler", type: "premium_gift" as const };
    ctx.store.prizes.push(gift);
    return gift;
  };

  it("an admin page shows the item's name to an admin, and only the generic label to a member, a visitor or for an unknown id", async () => {
    const prize = shopPrize();
    ctx.user = OWNER;
    expect(await adminPrizeTitle(params(prize.id))).toEqual({ title: prize.name });
    expect(await adminPrizeTitle(params("no-such-prize"))).toEqual({ title: "Prize" });
    ctx.user = MEMBER;
    expect(await adminPrizeTitle(params(prize.id))).toEqual({ title: "Prize" });
    ctx.user = null;
    expect(await adminPrizeTitle(params(prize.id))).toEqual({ title: "Prize" });
  });

  it("the gift shelf names premium gifts only (the page 404s for anything else)", async () => {
    ctx.user = OWNER;
    const gift = premiumGift();
    expect(await giftShelfTitle(params(gift.id))).toEqual({ title: "Test tumbler" });
    expect(await giftShelfTitle(params(shopPrize().id))).toEqual({ title: "Gift" });
  });

  it("a reward's page names it for a signed-in teammate while the shop shows it, else \"Reward\"", async () => {
    const prize = shopPrize();
    ctx.user = MEMBER;
    expect(await rewardTitle(params(prize.id))).toEqual({ title: prize.name });
    ctx.user = { ...MEMBER, signInMethod: "other" };
    expect(await rewardTitle(params(prize.id))).toEqual({ title: "Reward" });
    ctx.user = null;
    expect(await rewardTitle(params(prize.id))).toEqual({ title: "Reward" });
    ctx.user = MEMBER;
    ctx.store.prizes.find((p) => p.id === prize.id)!.isPublished = false;
    expect(await rewardTitle(params(prize.id))).toEqual({ title: "Reward" });
    ctx.store.prizes.find((p) => p.id === prize.id)!.isPublished = true;
    ctx.store.settings.pointsEnabled = false;
    expect(await rewardTitle(params(prize.id))).toEqual({ title: "Reward" });
  });
});
