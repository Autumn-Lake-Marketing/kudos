/**
 * The gift photo import (Admin > Rewards > Gift shelf > Import photos): super admins and owners
 * only, one gift per request, matched by prize_sourcing.seed_key, premium gifts only, idempotent,
 * Replace swaps only that gift's photos, and every file is checked. Fake JPEG bytes and
 * MemoryStore only; no photo files are read or committed, nothing is uploaded anywhere.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import type { KudosRole } from "@/lib/domain/types";
import { checkImportPath, importObjectPath, parseImportManifest, pathInFolder } from "@/lib/premium/photo-import";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows, SHELF_PLACEHOLDER_IMAGE } from "@/lib/seed/premium-shelf";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getAdminDeps: async () => ({ store: ctx.store, slack: null }),
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getPointsWriter: async () => ctx.store,
  getNotificationSlack: () => null,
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

const { checkGiftImportAction, importGiftPhotosAction } = await import("@/app/admin/rewards/gift-shelf/import/actions");
const { default: ImportPage } = await import("@/app/admin/rewards/gift-shelf/import/page");
const { default: GiftShelfPage } = await import("@/app/admin/rewards/gift-shelf/page");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const DANIEL = "daniel.levi@example.com";
const MAYA = "maya.cohen@example.com";
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(ctx.store.people.find((p) => p.email === email)!.id, role);
const GO = "jbl-go-4";
const gift = (key: string) => ctx.store.prizes.find((p) => p.id === `premium-${key}`)!;

const KB = 1024;
function jpeg(name: string, bytes = 50 * KB) {
  const body = new Uint8Array(bytes);
  body.set([0xff, 0xd8, 0xff, 0xe0]);
  return new File([body], name, { type: "image/jpeg" });
}
function png(name: string) {
  const body = new Uint8Array(1000);
  body.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new File([body], name, { type: "image/png" });
}
function giftForm(slug: string, photos: File[], options: { replace?: boolean; description?: string; highlights?: unknown } = {}) {
  const fd = new FormData();
  fd.set("slug", slug);
  fd.set("description", options.description ?? "A small speaker that clips on a bag.");
  fd.set("highlights", JSON.stringify(options.highlights ?? ["Waterproof", "7-hour battery"]));
  if (options.replace) fd.set("replace", "1");
  for (const file of photos) fd.append("photos", file, file.name);
  return fd;
}
const three = () => [jpeg("01.jpg"), jpeg("02.jpg"), jpeg("03.jpg")];

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  const shelf = premiumShelfRows({ published: ["jbl-go-4"] });
  ctx.store.prizes.push(...shelf.prizes);
  for (const s of shelf.sourcing) ctx.store.sourcing.set(s.prizeId, s);
  ctx.user = OWNER;
});

describe("the folder rules (pure)", () => {
  it("accepts <slug>/NN.(jpg|png|webp) under the gift's own folder only", () => {
    expect(checkImportPath("jbl-go-4/01.jpg", GO)).toEqual({ ok: true, number: "01", ext: "jpg" });
    expect(checkImportPath("jbl-go-4/06.webp", GO)).toMatchObject({ ok: true, ext: "webp" });
    for (const bad of ["jbl-go-4/../yeti/01.jpg", "../jbl-go-4/01.jpg", "/jbl-go-4/01.jpg", "jbl-go-4\\01.jpg", "other/01.jpg", "jbl-go-4/1.jpg", "jbl-go-4/01.gif", "jbl-go-4/01.jpeg", "jbl-go-4/01.JPG", "jbl-go-4/a/01.jpg", "jbl-go-4/01.jpg.exe", 7]) {
      expect(checkImportPath(bad, GO), String(bad)).toMatchObject({ ok: false });
    }
  });

  it("reads descriptions.json: bad slugs, too many photos, repeats and traversal are reported per gift", () => {
    const parsed = parseImportManifest({
      items: [
        { slug: GO, description: "x", highlights: ["a"], images: ["jbl-go-4/01.jpg"] },
        { slug: "Bad Slug", images: ["Bad Slug/01.jpg"] },
        { slug: "too-many", images: ["01", "02", "03", "04", "05", "06", "07"].map((n) => `too-many/${n}.jpg`) },
        { slug: "twice", images: ["twice/01.jpg", "twice/01.jpg"] },
        { slug: "sneaky", images: ["sneaky/../../etc/01.jpg"] },
        { slug: GO, images: ["jbl-go-4/01.jpg"] },
      ],
    });
    expect("items" in parsed && parsed.items.map((i) => i.slug)).toEqual([GO]);
    expect("problems" in parsed && parsed.problems.map((p) => p.slug)).toEqual(["Bad Slug", "too-many", "twice", "sneaky", GO]);
    expect(parseImportManifest({ nope: [] })).toMatchObject({ error: expect.stringContaining("items") });
  });

  it("finds a file's place in the picked folder, and names the stored object", () => {
    expect(pathInFolder("gift-images/jbl-go-4/01.jpg")).toBe("jbl-go-4/01.jpg");
    expect(pathInFolder("gift-images/descriptions.json")).toBe("descriptions.json");
    expect(importObjectPath("p1", GO, "02", "jpg")).toBe("prizes/p1/jbl-go-4-02.jpg");
  });
});

describe("importing a gift", () => {
  it("uploads to prizes/<id>/<seed_key>-NN.ext, adds the photos in order with alt text, drops the placeholder, writes the description", async () => {
    expect(gift(GO).images.map((i) => i.url)).toEqual([SHELF_PLACEHOLDER_IMAGE]);
    const result = await importGiftPhotosAction(giftForm(GO, three()));
    expect(result).toEqual({ slug: GO, status: "added", name: "JBL Go 4", photos: 3, message: "3 photos and the description added." });
    const g = gift(GO);
    expect(g.images.map((i) => [i.storagePath, i.alt, i.sortOrder])).toEqual([
      [`prizes/${g.id}/jbl-go-4-01.jpg`, "JBL Go 4, photo 1", 0],
      [`prizes/${g.id}/jbl-go-4-02.jpg`, "JBL Go 4, photo 2", 1],
      [`prizes/${g.id}/jbl-go-4-03.jpg`, "JBL Go 4, photo 3", 2],
    ]);
    expect(g.images.some((i) => i.url === SHELF_PLACEHOLDER_IMAGE)).toBe(false);
    expect(ctx.store.uploads.get(`prizes/${g.id}/jbl-go-4-01.jpg`)?.contentType).toBe("image/jpeg");
    expect(g.description).toBe("A small speaker that clips on a bag.\n\n- Waterproof\n- 7-hour battery");
  });

  it("a rerun skips it and changes nothing; Check folder says so too", async () => {
    await importGiftPhotosAction(giftForm(GO, three()));
    const before = JSON.stringify(gift(GO));
    const uploads = ctx.store.uploads.size;
    expect(await importGiftPhotosAction(giftForm(GO, three(), { description: "Changed" }))).toMatchObject({ status: "skipped" });
    expect(JSON.stringify(gift(GO))).toBe(before);
    expect(ctx.store.uploads.size).toBe(uploads);
    expect(await checkGiftImportAction([GO, "yeti-rambler-20-oz-tumbler"], false)).toEqual([
      expect.objectContaining({ slug: GO, status: "skipped" }),
      expect.objectContaining({ slug: "yeti-rambler-20-oz-tumbler", status: "ready", name: "YETI Rambler 20 oz Tumbler" }),
    ]);
    expect(await checkGiftImportAction([GO], true)).toEqual([expect.objectContaining({ slug: GO, status: "ready", message: "Its photos will be replaced." })]);
  });

  it("Replace swaps that gift's photos and leaves every other gift alone", async () => {
    await importGiftPhotosAction(giftForm(GO, three()));
    await importGiftPhotosAction(giftForm("yeti-rambler-20-oz-tumbler", [jpeg("01.jpg"), jpeg("02.jpg")]));
    const yeti = JSON.stringify(gift("yeti-rambler-20-oz-tumbler"));
    const oldThird = `prizes/${gift(GO).id}/jbl-go-4-03.jpg`;
    const result = await importGiftPhotosAction(giftForm(GO, [png("01.png"), jpeg("02.jpg")], { replace: true, description: "New words.", highlights: ["One"] }));
    expect(result).toMatchObject({ status: "added", photos: 2 });
    const g = gift(GO);
    // 01.png is a new name; 02.jpg was still the old photo's, so the new one gets a fresh name.
    expect(g.images.map((i) => i.storagePath)).toEqual([`prizes/${g.id}/jbl-go-4-01.png`, expect.stringMatching(new RegExp(`^prizes/${g.id}/jbl-go-4-02-[0-9a-f]{8}\\.jpg$`))]);
    expect(ctx.store.uploads.has(`prizes/${g.id}/jbl-go-4-02.jpg`)).toBe(false);
    expect(ctx.store.uploads.has(oldThird)).toBe(false);
    expect(ctx.store.uploads.has(`prizes/${g.id}/jbl-go-4-01.jpg`)).toBe(false);
    expect(g.description).toBe("New words.\n\n- One");
    expect(JSON.stringify(gift("yeti-rambler-20-oz-tumbler"))).toBe(yeti);
  });

  it("a gift with a photo bundled in the app: skipped without Replace; with it, only the imported ones are left, the first the cover", async () => {
    const ROAM = "sonos-roam-2";
    const bundled = `/prize-photos/${ROAM}/01.jpg`;
    expect(gift(ROAM).images.map((i) => i.url)).toEqual([bundled]);
    const before = JSON.stringify(gift(ROAM));
    expect(await checkGiftImportAction([ROAM], false)).toEqual([expect.objectContaining({ status: "skipped", message: "Already has photos (tick Replace existing photos to swap them)." })]);
    expect(await importGiftPhotosAction(giftForm(ROAM, three()))).toMatchObject({ status: "skipped" });
    expect(JSON.stringify(gift(ROAM))).toBe(before);
    expect(ctx.store.uploads.size).toBe(0);

    expect(await checkGiftImportAction([ROAM], true)).toEqual([expect.objectContaining({ status: "ready", message: "Its photos will be replaced." })]);
    // A full gallery's worth: the bundled one doesn't count against the cap once it's replaced.
    const six = ["01", "02", "03", "04", "05", "06"].map((n) => jpeg(`${n}.jpg`, 10 * KB));
    expect(await importGiftPhotosAction(giftForm(ROAM, six, { replace: true }))).toMatchObject({ status: "added", photos: 6 });
    const g = gift(ROAM);
    expect(g.images.map((i) => [i.storagePath, i.url, i.sortOrder])).toEqual([1, 2, 3, 4, 5, 6].map((n) => [`prizes/${g.id}/${ROAM}-0${n}.jpg`, null, n - 1]));
    // Run again with Replace: still six, no second cover.
    expect(await importGiftPhotosAction(giftForm(ROAM, three(), { replace: true }))).toMatchObject({ status: "added", photos: 3 });
    expect(gift(ROAM).images).toHaveLength(3);
    expect(gift(ROAM).images.filter((i) => i.sortOrder === 0)).toHaveLength(1);
  });

  it("an unknown slug is reported, never created", async () => {
    const count = ctx.store.prizes.length;
    expect(await importGiftPhotosAction(giftForm("not-on-the-shelf", three()))).toMatchObject({ status: "error", message: expect.stringMatching(/No gift on the shelf/) });
    expect(await checkGiftImportAction(["not-on-the-shelf"], false)).toEqual([expect.objectContaining({ status: "error" })]);
    expect(ctx.store.prizes).toHaveLength(count);
    expect(ctx.store.uploads.size).toBe(0);
  });

  it("a gift card or any other reward is never touched, even with a matching key", async () => {
    for (const type of ["gift_card", "custom"] as const) {
      const other = ctx.store.prizes.find((p) => p.type === type)!;
      ctx.store.sourcing.set(other.id, { ...ctx.store.sourcing.get(gift(GO).id)!, prizeId: other.id, seedKey: `fake-${type.replace("_", "-")}` });
      const before = JSON.stringify(other);
      expect(await importGiftPhotosAction(giftForm(`fake-${type.replace("_", "-")}`, three()))).toMatchObject({ status: "error", message: "That isn't a premium gift, so it was left alone." });
      expect(JSON.stringify(ctx.store.prizes.find((p) => p.id === other.id))).toBe(before);
    }
    expect(ctx.store.uploads.size).toBe(0);
  });

  const refused: [string, () => File[], RegExp][] = [
    ["more than 6 files", () => ["01", "02", "03", "04", "05", "06", "07"].map((n) => jpeg(`${n}.jpg`, 1000)), /At most 6 photos/],
    ["a file over 2 MB", () => [jpeg("01.jpg", 2 * 1024 * KB + 1)], /2 MB/],
    ["a bad extension", () => [jpeg("01.gif")], /two digits and \.jpg, \.png or \.webp/],
    ["a name that isn't NN", () => [jpeg("cover.jpg")], /two digits/],
    ["a non-image body", () => [new File(["<html><script>alert(1)</script></html>"], "01.jpg", { type: "image/jpeg" })], /PNG, JPEG, WebP or GIF/],
    ["a PNG named .jpg", () => [png("01.jpg")], /isn't a \.jpg image/],
    ["path traversal", () => [jpeg("../01.jpg")], /can't leave the gift's folder/],
    ["a deeper path", () => [jpeg("x/01.jpg")], /own folder/],
    ["the same photo twice", () => [jpeg("01.jpg"), jpeg("01.jpg")], /listed twice/],
    ["no photos", () => [], /No photos listed/],
    ["more than one request can carry", () => ["01", "02"].map((n) => jpeg(`${n}.jpg`, 1.9 * 1024 * KB)), /3\.75 MB/],
  ];
  for (const [what, files, message] of refused) {
    it(`refuses ${what} before anything is written`, async () => {
      const before = JSON.stringify(gift(GO));
      expect(await importGiftPhotosAction(giftForm(GO, files()))).toMatchObject({ status: "error", message: expect.stringMatching(message) });
      expect(JSON.stringify(gift(GO))).toBe(before);
      expect(ctx.store.uploads.size).toBe(0);
    });
  }

  it("refuses a bad slug or unreadable highlights", async () => {
    expect(await importGiftPhotosAction(giftForm("../etc", three()))).toMatchObject({ status: "error" });
    const fd = giftForm(GO, three());
    fd.set("highlights", "{not json");
    expect(await importGiftPhotosAction(fd)).toMatchObject({ status: "error", message: "The highlights couldn't be read." });
    expect(await importGiftPhotosAction(giftForm(GO, three(), { highlights: [{ html: "<b>" }] }))).toMatchObject({ status: "error" });
    expect(ctx.store.uploads.size).toBe(0);
  });
});

describe("who may import", () => {
  it("a regular admin, a member and signed-out people are refused on the server; nothing changes", async () => {
    await giveRole(DANIEL, "admin");
    const before = JSON.stringify(ctx.store.prizes);
    for (const user of [as(DANIEL), as(MAYA), null]) {
      ctx.user = user;
      await expect(importGiftPhotosAction(giftForm(GO, three()))).rejects.toThrow(/Admin access required/);
      await expect(checkGiftImportAction([GO], false)).rejects.toThrow(/Admin access required/);
    }
    expect(JSON.stringify(ctx.store.prizes)).toBe(before);
    expect(ctx.store.uploads.size).toBe(0);
  });

  it("a super admin may", async () => {
    await giveRole(DANIEL, "super_admin");
    ctx.user = as(DANIEL);
    expect(await importGiftPhotosAction(giftForm(GO, three()))).toMatchObject({ status: "added" });
  });

  it("the page and the Gift shelf's \"Import photos\" link are for super admins and owners only", async () => {
    const shelf = () => GiftShelfPage({ searchParams: Promise.resolve({}) }).then(renderToStaticMarkup);
    expect(await shelf()).toContain('href="/admin/rewards/gift-shelf/import"');
    const page = renderToStaticMarkup(await ImportPage());
    expect(page).toContain("Import gift photos");
    expect(page).toContain("Check folder");
    expect(page).toContain("Replace existing photos");
    await giveRole(DANIEL, "admin");
    ctx.user = as(DANIEL);
    expect(await shelf()).not.toContain("gift-shelf/import");
    expect(await shelf()).not.toMatch(/only super admins/i);
    await expect(ImportPage()).rejects.toThrow("NOT_FOUND");
  });
});

describe("review round 1 fixes (import)", () => {
  it("Replace never overwrites a file a duplicated prize still shows (Codex F1, Opus F3, Grok F1)", async () => {
    await importGiftPhotosAction(giftForm(GO, three()));
    const original = gift(GO);
    const firstPath = original.images[0]!.storagePath!;
    const before = Buffer.from(ctx.store.uploads.get(firstPath)!.data);
    // A copy of the gift shares its photo files.
    const copy = await ctx.store.savePrize(null, { type: "custom", category: "experiences", name: "Copy", description: "", brand: null, pointCost: 1, stock: null, isPublished: false, denominations: [], variants: [] }, { images: original.images.map((i) => ({ storagePath: i.storagePath, url: null, alt: i.alt })) });
    const replacement = jpeg("01.jpg", 77 * KB);
    expect(await importGiftPhotosAction(giftForm(GO, [replacement], { replace: true }))).toMatchObject({ status: "added", photos: 1 });
    // The copy's files are untouched and still there.
    expect(Buffer.compare(ctx.store.uploads.get(firstPath)!.data, before)).toBe(0);
    const copied = ctx.store.prizes.find((p) => p.id === copy.id)!;
    expect(copied.images.every((i) => ctx.store.uploads.has(i.storagePath!))).toBe(true);
    // The gift has its new photo under a fresh name.
    const now = gift(GO).images;
    expect(now).toHaveLength(1);
    expect(now[0]!.storagePath).toMatch(new RegExp(`^prizes/${original.id}/jbl-go-4-01-[0-9a-f]{8}\\.jpg$`));
    expect(ctx.store.uploads.get(now[0]!.storagePath!)!.data.byteLength).toBe(77 * KB);
  });

  it("Replace without a copy: old files go, a name nobody uses keeps the plain name", async () => {
    await importGiftPhotosAction(giftForm(GO, three()));
    const id = gift(GO).id;
    expect(await importGiftPhotosAction(giftForm(GO, [png("01.png")], { replace: true }))).toMatchObject({ status: "added" });
    expect(gift(GO).images.map((i) => i.storagePath)).toEqual([`prizes/${id}/jbl-go-4-01.png`]);
    for (const n of ["01", "02", "03"]) expect(ctx.store.uploads.has(`prizes/${id}/jbl-go-4-${n}.jpg`)).toBe(false);
  });

  it("a file left by an unfinished run (no row uses it) is simply replaced", async () => {
    const id = gift(GO).id;
    await ctx.store.uploadPrizeImage(`prizes/${id}/jbl-go-4-01.jpg`, jpeg("x", 10), "image/jpeg");
    expect(await importGiftPhotosAction(giftForm(GO, three()))).toMatchObject({ status: "added" });
    expect(gift(GO).images[0]!.storagePath).toBe(`prizes/${id}/jbl-go-4-01.jpg`);
    expect(ctx.store.uploads.get(`prizes/${id}/jbl-go-4-01.jpg`)!.data.byteLength).toBe(50 * KB);
  });

  it("the description is written even if removing old files fails, and the gift counts as added (Neon F7)", async () => {
    await importGiftPhotosAction(giftForm(GO, three()));
    const spy = vi.spyOn(ctx.store, "removeUnusedPrizeImageObjects").mockRejectedValue(new Error("storage down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await importGiftPhotosAction(giftForm(GO, [jpeg("01.jpg")], { replace: true, description: "Fresh words.", highlights: ["New"] }))).toMatchObject({ status: "added" });
    expect(spy).toHaveBeenCalled();
    expect(gift(GO).description).toBe("Fresh words.\n\n- New");
    vi.restoreAllMocks();
  });

  it("a photo added at the same moment as an import: the import's own extra photos go, the other one stays, the description is still written (round 2: Codex F2, Neon F1, Grok F1)", async () => {
    const g = ctx.store.prizes.find((p) => p.id === gift(GO).id)!;
    const realAdd = ctx.store.addPrizeImages.bind(ctx.store);
    vi.spyOn(ctx.store, "addPrizeImages").mockImplementationOnce(async (...args) => {
      const out = await realAdd(...args);
      // Two photos from a gallery upload arrive right after the import's insert.
      await realAdd(g.id, [
        { storagePath: `prizes/${g.id}/other-1.png`, url: null, alt: "Other 1" },
        { storagePath: `prizes/${g.id}/other-2.png`, url: null, alt: "Other 2" },
      ]);
      return out;
    });
    const five = ["01", "02", "03", "04", "05"].map((n) => jpeg(`${n}.jpg`, 10 * KB));
    const result = await importGiftPhotosAction(giftForm(GO, five));
    expect(result).toMatchObject({ status: "error", photos: 4, message: expect.stringMatching(/1 of its photos weren't kept/) });
    const now = gift(GO).images;
    expect(now).toHaveLength(6);
    expect(now.map((i) => i.alt)).toEqual(expect.arrayContaining(["Other 1", "Other 2"]));
    expect(now[0]!.alt).toBe("JBL Go 4, photo 1");
    expect(gift(GO).description).toContain("- Waterproof");
    vi.restoreAllMocks();
  });

  it("one gift's import reads only its own shelf entry, not every prize (round 2: Neon F4)", async () => {
    const list = vi.spyOn(ctx.store, "listPrizes");
    expect(await importGiftPhotosAction(giftForm(GO, three()))).toMatchObject({ status: "added" });
    expect(list).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("Check folder reads the shelf once, however many gifts (Neon F5)", async () => {
    const sourcing = vi.spyOn(ctx.store, "listPrizeSourcing");
    const getPrize = vi.spyOn(ctx.store, "getPrize");
    const answer = await checkGiftImportAction([GO, "yeti-rambler-20-oz-tumbler", "ember-mug-2-10-oz", "nope"], false);
    expect(answer.map((r) => r.status)).toEqual(["ready", "ready", "ready", "error"]);
    expect(sourcing).toHaveBeenCalledTimes(1);
    expect(getPrize).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
