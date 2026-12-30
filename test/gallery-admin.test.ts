/**
 * The admin gallery (Admin > Prizes > a prize): up to 6 photos, drag / Move up / Move down / Make
 * cover, a description (alt) per photo, Remove, and the starter shelf's placeholder going once a
 * real photo is added. Admins only, on the server. MemoryStore and the fake Supabase client only;
 * nothing is uploaded anywhere.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import type { KudosRole, Prize } from "@/lib/domain/types";
import { isSameImageSet, MAX_IMAGES_PER_PRIZE, movedImageOrder, PHOTO_CAP_TEXT, PHOTO_ORDER_CHANGED_TEXT, photoCapProblem, sniffImageType } from "@/lib/points/prize-photos";
import { buildFakeData } from "@/lib/seed/fake-data";
import { premiumShelfRows, SHELF_PLACEHOLDER_IMAGE } from "@/lib/seed/premium-shelf";
import { FakeSupabase } from "./fake-supabase";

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
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const photoActions = await import("@/app/admin/prizes/photo-actions");
const { removePrizeImageAction, savePrizeAction } = await import("@/app/admin/points-actions");
const { default: EditPrizePage } = await import("@/app/admin/prizes/[id]/page");
const { default: GiftShelfPage } = await import("@/app/admin/rewards/gift-shelf/page");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true, signInMethod: "slack" };
const as = (email: string): SessionUser => ({ id: `u-${email}`, email, emailVerified: true, signInMethod: "slack" });
const MAYA = "maya.cohen@example.com";
const DANIEL = "daniel.levi@example.com";
const person = (email: string) => ctx.store.people.find((p) => p.email === email)!;
const giveRole = (email: string, role: KudosRole) => ctx.store.setRole(person(email).id, role);
const GIFT = "premium-jbl-charge-6";
const gift = (id = GIFT) => ctx.store.prizes.find((p) => p.id === id)!;
const ids = (p: Prize) => p.images.map((i) => i.id);

const png = (name = "photo.png", bytes = 2000) => {
  const body = new Uint8Array(bytes);
  body.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new File([body], name, { type: "image/png" });
};
function form(fields: Record<string, string | File | File[]>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const value of Array.isArray(v) ? v : [v]) fd.append(k, value);
  return fd;
}
const addPhoto = (prizeId: string, file = png(), alt = "") => photoActions.addPrizePhotoAction(null, form({ prizeId, photo: file, alt }));
async function withPhotos(n: number, id = GIFT) {
  for (let i = 0; i < n; i += 1) expect(await addPhoto(id, png(`p${i}.png`), `Photo ${i + 1}`)).toMatchObject({ ok: true });
  return gift(id);
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  const shelf = premiumShelfRows({ published: ["jbl-charge-6", "yeti-rambler-20-oz-tumbler"] });
  ctx.store.prizes.push(...shelf.prizes);
  for (const s of shelf.sourcing) ctx.store.sourcing.set(s.prizeId, s);
  ctx.user = OWNER;
});

describe("pure helpers", () => {
  it("sniffs PNG, JPEG, WebP and GIF from the bytes, nothing else", () => {
    const bytes = (...b: (number | string)[]) => new Uint8Array(b.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])));
    expect(sniffImageType(bytes(0x89, "PNG", 0x0d, 0x0a))).toBe("image/png");
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageType(bytes("GIF89a"))).toBe("image/gif");
    expect(sniffImageType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe("image/webp");
    expect(sniffImageType(bytes("<svg"))).toBeNull();
    expect(sniffImageType(bytes("<script>alert(1)</script>"))).toBeNull();
    expect(sniffImageType(new Uint8Array(16))).toBeNull();
  });

  it("caps a gallery at 6 (existing + new), without counting the placeholder", () => {
    const real = { storagePath: "prizes/x/a.png", url: null };
    const placeholder = { storagePath: null, url: SHELF_PLACEHOLDER_IMAGE };
    expect(MAX_IMAGES_PER_PRIZE).toBe(6);
    expect(photoCapProblem([placeholder], 6)).toBeNull();
    expect(photoCapProblem(Array(4).fill(real), 2)).toBeNull();
    expect(photoCapProblem(Array(4).fill(real), 3)).toMatch(/has 4, so add up to 2 more/);
    expect(photoCapProblem(Array(6).fill(real), 1)).toBe(PHOTO_CAP_TEXT);
    expect(photoCapProblem(Array(6).fill(real), 0)).toBeNull();
  });

  it("moves a photo up, down or to the cover, and checks an order is exactly the prize's photos", () => {
    expect(movedImageOrder(["a", "b", "c"], "c", "cover")).toEqual(["c", "a", "b"]);
    expect(movedImageOrder(["a", "b", "c"], "b", "up")).toEqual(["b", "a", "c"]);
    expect(movedImageOrder(["a", "b", "c"], "b", "down")).toEqual(["a", "c", "b"]);
    expect(movedImageOrder(["a", "b", "c"], "a", "up")).toEqual(["a", "b", "c"]);
    expect(movedImageOrder(["a", "b", "c"], "z", "up")).toBeNull();
    const photos = [{ id: "a" }, { id: "b" }];
    expect(isSameImageSet(photos, ["b", "a"])).toBe(true);
    expect(isSameImageSet(photos, ["a"])).toBe(false);
    expect(isSameImageSet(photos, ["a", "a"])).toBe(false);
    expect(isSameImageSet(photos, ["a", "other"])).toBe(false);
    expect(isSameImageSet(photos, ["a", "b", "c"])).toBe(false);
  });
});

describe("adding photos", () => {
  it("the first real photo replaces the starter shelf's placeholder (and becomes the cover)", async () => {
    expect(gift().images.map((i) => i.url)).toEqual([SHELF_PLACEHOLDER_IMAGE]);
    expect(await addPhoto(GIFT, png(), "JBL Charge 6, front")).toEqual({ ok: true, message: "Photo added." });
    const after = gift();
    expect(after.images).toHaveLength(1);
    expect(after.images[0]).toMatchObject({ url: null, alt: "JBL Charge 6, front", sortOrder: 0 });
    expect(after.images[0]!.storagePath).toMatch(new RegExp(`^prizes/${GIFT}/[0-9a-f-]+\\.png$`));
    expect(ctx.store.uploads.get(after.images[0]!.storagePath!)?.contentType).toBe("image/png");
  });

  it("the prize form's save removes the placeholder too", async () => {
    const yeti = gift("premium-yeti-rambler-20-oz-tumbler");
    const result = await savePrizeAction(
      null,
      form({ id: yeti.id, type: "premium_gift", name: yeti.name, brand: yeti.brand ?? "", description: yeti.description, pointCost: String(yeti.pointCost), isPublished: "on", images: png() }),
    );
    expect(result).toMatchObject({ ok: true });
    const after = gift(yeti.id);
    expect(after.images.map((i) => [Boolean(i.storagePath), i.sortOrder])).toEqual([[true, 0]]);
  });

  it("stops at 6 photos, existing + new, in the gallery and in the prize form", async () => {
    await withPhotos(5);
    expect(await savePrizeAction(null, form({ id: GIFT, type: "premium_gift", name: gift().name, pointCost: "100", isPublished: "on", images: [png("a.png"), png("b.png")] }))).toMatchObject({
      ok: false,
      message: expect.stringMatching(/has 5, so add up to 1 more/),
    });
    expect(gift().images).toHaveLength(5);
    expect(await addPhoto(GIFT)).toMatchObject({ ok: true });
    expect(gift().images).toHaveLength(6);
    const uploads = ctx.store.uploads.size;
    expect(await addPhoto(GIFT)).toEqual({ ok: false, message: PHOTO_CAP_TEXT });
    expect(await savePrizeAction(null, form({ id: GIFT, type: "premium_gift", name: gift().name, pointCost: "100", isPublished: "on", imageUrl: "https://images.example.com/x.png" }))).toMatchObject({ ok: false, message: PHOTO_CAP_TEXT });
    expect(gift().images).toHaveLength(6);
    expect(ctx.store.uploads.size).toBe(uploads);
  });

  it("refuses a file that isn't an image, or one over 2 MB, before uploading", async () => {
    expect(await addPhoto(GIFT, new File(["<svg onload=alert(1)>"], "x.png", { type: "image/png" }))).toMatchObject({ ok: false, message: expect.stringMatching(/PNG, JPEG, WebP or GIF/) });
    expect(await addPhoto(GIFT, png("big.png", 2 * 1024 * 1024 + 1))).toMatchObject({ ok: false, message: expect.stringMatching(/2 MB/) });
    expect(ctx.store.uploads.size).toBe(0);
    expect(gift().images.map((i) => i.url)).toEqual([SHELF_PLACEHOLDER_IMAGE]);
  });
});

describe("ordering and descriptions", () => {
  it("drag and drop saves the whole order; ids of another prize, missing or repeated ones are refused", async () => {
    const before = await withPhotos(3);
    const [a, b, c] = ids(before);
    expect(await photoActions.reorderPrizeImagesAction(GIFT, [c, a, b])).toEqual({ ok: true, message: "Saved" });
    expect(gift().images.map((i) => [i.id, i.sortOrder])).toEqual([
      [c, 0],
      [a, 1],
      [b, 2],
    ]);
    const other = await withPhotos(1, "premium-yeti-rambler-20-oz-tumbler");
    const foreign = other.images[0]!.id;
    for (const bad of [[c, a, foreign], [c, a], [c, a, b, foreign], [c, c, a], [], "nope", [1, 2, 3]]) {
      expect(await photoActions.reorderPrizeImagesAction(GIFT, bad)).toEqual({ ok: false, message: PHOTO_ORDER_CHANGED_TEXT });
    }
    expect(ids(gift())).toEqual([c, a, b]);
    expect(ids(gift("premium-yeti-rambler-20-oz-tumbler"))).toEqual([foreign]);
    await expect(ctx.store.reorderPrizeImages(GIFT, [c!, a!, foreign])).rejects.toThrow(PointsRuleError);
  });

  it("Make cover puts a photo first; Move up / Move down swap it with its neighbor", async () => {
    const [a, b, c] = ids(await withPhotos(3));
    const move = (imageId: string, m: string) => photoActions.movePrizeImageAction(null, form({ prizeId: GIFT, imageId, move: m }));
    expect(await move(c!, "cover")).toEqual({ ok: true, message: "That photo is the cover now." });
    expect(gift().images.map((i) => [i.id, i.sortOrder])).toEqual([
      [c, 0],
      [a, 1],
      [b, 2],
    ]);
    expect(await move(b!, "up")).toMatchObject({ ok: true });
    expect(ids(gift())).toEqual([c, b, a]);
    expect(await move(c!, "down")).toMatchObject({ ok: true });
    expect(ids(gift())).toEqual([b, c, a]);
    const foreign = (await withPhotos(1, "premium-yeti-rambler-20-oz-tumbler")).images[0]!.id;
    expect(await move(foreign, "cover")).toEqual({ ok: false, message: PHOTO_ORDER_CHANGED_TEXT });
    expect(await move(a!, "sideways")).toMatchObject({ ok: false });
    expect(ids(gift())).toEqual([b, c, a]);
  });

  it("edits a photo's description (one line, 200 characters), only on its own prize", async () => {
    const [a] = ids(await withPhotos(1));
    expect(await photoActions.savePrizeImageAltAction(null, form({ prizeId: GIFT, imageId: a!, alt: "  JBL Charge 6\nside view  " }))).toEqual({ ok: true, message: "Saved." });
    expect(gift().images[0]!.alt).toBe("JBL Charge 6 side view");
    await photoActions.savePrizeImageAltAction(null, form({ prizeId: GIFT, imageId: a!, alt: "x".repeat(300) }));
    expect(gift().images[0]!.alt).toHaveLength(200);
    expect(await photoActions.savePrizeImageAltAction(null, form({ prizeId: "premium-yeti-rambler-20-oz-tumbler", imageId: a!, alt: "Hijack" }))).toEqual({ ok: false, message: PHOTO_ORDER_CHANGED_TEXT });
    expect(gift().images[0]!.alt).toHaveLength(200);
  });

  it("Remove takes only that prize's photo, and its file unless a copy still shows it", async () => {
    const [a, b] = ids(await withPhotos(2));
    const pathA = gift().images[0]!.storagePath!;
    const pathB = gift().images[1]!.storagePath!;
    // A copy of the gift shares photo b's file.
    const copy = await ctx.store.savePrize(null, { type: "custom", category: "experiences", name: "Copy", description: "", brand: null, pointCost: 1, stock: null, isPublished: false, denominations: [], variants: [] }, { images: [{ storagePath: pathB, url: null, alt: "" }] });
    expect(await removePrizeImageAction(null, form({ prizeId: "premium-yeti-rambler-20-oz-tumbler", imageId: a! }))).toMatchObject({ ok: true });
    expect(ids(gift())).toEqual([a, b]);
    expect(await removePrizeImageAction(null, form({ prizeId: GIFT, imageId: a! }))).toEqual({ ok: true, message: "Photo removed." });
    expect(ids(gift())).toEqual([b]);
    expect(ctx.store.uploads.has(pathA)).toBe(false);
    expect(await removePrizeImageAction(null, form({ prizeId: GIFT, imageId: b! }))).toMatchObject({ ok: true });
    expect(ctx.store.uploads.has(pathB)).toBe(true);
    expect(gift(copy.id).images).toHaveLength(1);
  });
});

describe("who may change the gallery", () => {
  const calls = (imageId: string) =>
    [
      ["add", () => addPhoto(GIFT)],
      ["reorder", () => photoActions.reorderPrizeImagesAction(GIFT, [imageId])],
      ["move", () => photoActions.movePrizeImageAction(null, form({ prizeId: GIFT, imageId, move: "cover" }))],
      ["alt", () => photoActions.savePrizeImageAltAction(null, form({ prizeId: GIFT, imageId, alt: "Hacked" }))],
      ["remove", () => removePrizeImageAction(null, form({ prizeId: GIFT, imageId }))],
    ] as const;

  it("members, signed-out people and lookalike emails are refused on the server, and nothing changes", async () => {
    const [a] = ids(await withPhotos(1));
    const before = JSON.stringify(gift());
    const uploads = ctx.store.uploads.size;
    for (const user of [as(MAYA), null, as("admin@evil-example.com")]) {
      ctx.user = user;
      for (const [name, call] of calls(a!)) await expect(call(), `${name} as ${user?.email ?? "signed out"}`).rejects.toThrow(/Admin access required/);
    }
    expect(JSON.stringify(gift())).toBe(before);
    expect(ctx.store.uploads.size).toBe(uploads);
  });

  it("a regular admin may (the gallery isn't a super-admin control)", async () => {
    await giveRole(DANIEL, "admin");
    ctx.user = as(DANIEL);
    const [a, b] = ids(await withPhotos(2));
    expect(await photoActions.savePrizeImageAltAction(null, form({ prizeId: GIFT, imageId: b!, alt: "Back" }))).toMatchObject({ ok: true });
    expect(await photoActions.reorderPrizeImagesAction(GIFT, [b, a])).toMatchObject({ ok: true });
    expect(gift().images.map((i) => i.alt)).toEqual(["Back", "Photo 1"]);
  });
});

describe("the pages", () => {
  it("the prize page lists the photos with Cover, Make cover, Move up / down, the description and the count", async () => {
    await withPhotos(3);
    const html = renderToStaticMarkup(await EditPrizePage({ params: Promise.resolve({ id: GIFT }), searchParams: Promise.resolve({}) }));
    expect(html).toContain("3 of 6");
    expect(html).toContain("PNG, JPG or WebP, up to 2 MB each, 6 photos max.");
    expect(html).toContain("Cover");
    expect(html.match(/Make cover/g)).toHaveLength(2);
    expect(html.match(/Move up/g)).toHaveLength(2);
    expect(html.match(/Move down/g)).toHaveLength(2);
    expect(html.match(/name="alt"/g)?.length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('aria-label="Move Photo 1"');
    expect(html).toContain(`href="/rewards/${GIFT}"`);
  });

  it("the Gift shelf shows each gift's cover and \"N of 6 photos\"", async () => {
    await withPhotos(2);
    const html = renderToStaticMarkup(await GiftShelfPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("2 of 6 photos");
    expect(html).toContain("0 of 6 photos");
  });
});

describe("SupabaseStore gallery writes (fake client)", () => {
  function setup() {
    const db = new FakeSupabase();
    db.table("prize_images").push(
      { id: "i1", prize_id: "p1", storage_path: "prizes/p1/a.png", url: null, alt: "", sort_order: 0 },
      { id: "i2", prize_id: "p1", storage_path: "prizes/p1/b.png", url: null, alt: "", sort_order: 1 },
      { id: "i3", prize_id: "p2", storage_path: "prizes/p1/b.png", url: null, alt: "", sort_order: 0 },
    );
    return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
  }
  const writes = (db: FakeSupabase) => db.calls.filter((c) => c.action !== "select");

  it("reorder: checks the set first and writes nothing for an id of another prize", async () => {
    const { db, store } = setup();
    await expect(store.reorderPrizeImages("p1", ["i2", "i3"])).rejects.toThrow(PHOTO_ORDER_CHANGED_TEXT);
    expect(writes(db)).toHaveLength(0);
    await store.reorderPrizeImages("p1", ["i2", "i1"]);
    expect(writes(db).every((c) => c.filters.some((f) => f.column === "prize_id" && f.value === "p1"))).toBe(true);
    expect(db.table("prize_images").map((r) => [r.id, r.sort_order])).toEqual([
      ["i1", 1],
      ["i2", 0],
      ["i3", 0],
    ]);
  });

  it("alt: only that prize's photo (none found = refused)", async () => {
    const { db, store } = setup();
    await expect(store.setPrizeImageAlt("p2", "i1", "x")).rejects.toThrow(PointsRuleError);
    expect(db.table("prize_images").find((r) => r.id === "i1")!.alt).toBe("");
    await store.setPrizeImageAlt("p1", "i1", "Front");
    expect(db.table("prize_images").find((r) => r.id === "i1")!.alt).toBe("Front");
  });

  it("removes only files under the prize's own folder that no row uses any more", async () => {
    const { db, store } = setup();
    await store.removePrizeImages("p1", ["i1", "i2", "i3"]);
    expect(db.table("prize_images").map((r) => r.id)).toEqual(["i3"]);
    await store.removeUnusedPrizeImageObjects("p1", ["prizes/p1/a.png", "prizes/p1/b.png", "prizes/p2/z.png", "other/a.png"]);
    expect(db.storageCalls).toEqual([{ bucket: "kudos-prize-images", action: "remove", paths: ["prizes/p1/a.png"] }]);
  });

  it("adds photos after the last one, in order, in one insert", async () => {
    const { db, store } = setup();
    const added = await store.addPrizeImages("p1", [
      { storagePath: "prizes/p1/c.png", url: null, alt: "C" },
      { storagePath: "prizes/p1/d.png", url: null, alt: "D" },
    ]);
    expect(added.map((i) => [i.alt, i.sortOrder])).toEqual([
      ["C", 2],
      ["D", 3],
    ]);
    expect(writes(db).filter((c) => c.action === "insert")).toHaveLength(1);
  });
});

describe("review round 1 fixes", () => {
  it("two uploads at the same moment with 5 photos: never 7; each refused one is told why, and what's kept matches what was said (Codex F2)", async () => {
    await withPhotos(5);
    const results = await Promise.all([addPhoto(GIFT, png("a.png")), addPhoto(GIFT, png("b.png"))]);
    expect(results.filter((r) => r?.ok).length).toBeLessThanOrEqual(1);
    for (const r of results.filter((x) => !x?.ok)) expect(r!.message).toMatch(/^A gift holds up to 6 photos\. Remove one first\. \(Another photo may have been added/);
    expect(gift().images).toHaveLength(5 + results.filter((r) => r?.ok).length);
    expect(gift().images.length).toBeLessThanOrEqual(6);
    // Trying again fills the last place.
    if (gift().images.length === 5) expect(await addPhoto(GIFT, png("c.png"))).toMatchObject({ ok: true });
    expect(gift().images).toHaveLength(6);
  });

  it("keepPhotoCap goes by count: over 6, this request's own photos go (row and file), wherever they sort; never another's", async () => {
    const { keepPhotoCap } = await import("@/lib/points/gallery");
    await withPhotos(6);
    await ctx.store.uploadPrizeImage(`prizes/${GIFT}/extra.png`, png(), "image/png");
    const [extra] = await ctx.store.addPrizeImages(GIFT, [{ storagePath: `prizes/${GIFT}/extra.png`, url: null, alt: "" }]);
    // Someone else's request: nothing of theirs to take back.
    expect(await keepPhotoCap(ctx.store, GIFT, ["not-a-photo-here"])).toBe(0);
    expect(gift().images).toHaveLength(7);
    expect(await keepPhotoCap(ctx.store, GIFT, [extra!.id])).toBe(1);
    expect(gift().images).toHaveLength(6);
    expect(ctx.store.uploads.has(`prizes/${GIFT}/extra.png`)).toBe(false);
    // At 6 or fewer nothing is taken back.
    expect(await keepPhotoCap(ctx.store, GIFT, [gift().images[0]!.id])).toBe(0);
  });

  it("the Postgres race: both inserts get place 5 and the later one sorts first; it still never stays at 7 (round 2: Codex F2, Opus F1, Neon F3)", async () => {
    const { keepPhotoCap } = await import("@/lib/points/gallery");
    await withPhotos(5);
    const row = (id: string) => ({ id, prizeId: GIFT, storagePath: `prizes/${GIFT}/${id}.png`, url: null, alt: "", sortOrder: 5 });
    const g = ctx.store.prizes.find((p) => p.id === GIFT)!;
    // A inserts (id sorts last) and checks: 6, fine.
    g.images.push(row("zzzz-a"));
    expect(await keepPhotoCap(ctx.store, GIFT, ["zzzz-a"])).toBe(0);
    // B inserts with the same place and an id that sorts first, then checks: 7, so B's goes.
    g.images.push(row("0000-b"));
    expect(await keepPhotoCap(ctx.store, GIFT, ["0000-b"])).toBe(1);
    expect(gift().images.map((i) => i.id)).toContain("zzzz-a");
    expect(gift().images.map((i) => i.id)).not.toContain("0000-b");
    expect(gift().images).toHaveLength(6);
  });

  it("the prize form never takes back a photo another admin added during its save (round 2: Opus F2, Neon F2, Grok F2)", async () => {
    await withPhotos(5);
    const realSave = ctx.store.savePrize.bind(ctx.store);
    let theirs = "";
    vi.spyOn(ctx.store, "savePrize").mockImplementationOnce(async (...args) => {
      // Another admin's gallery upload lands while this form is saving.
      theirs = (await ctx.store.addPrizeImages(GIFT, [{ storagePath: `prizes/${GIFT}/theirs.png`, url: null, alt: "Theirs" }]))[0]!.id;
      return realSave(...args);
    });
    const result = await savePrizeAction(null, form({ id: GIFT, type: "premium_gift", name: gift().name, pointCost: "100", isPublished: "on", images: png("mine.png") }));
    expect(result).toEqual({ ok: false, message: "Saved, but A gift holds up to 6 photos. One new photo wasn't added." });
    expect(gift().images.map((i) => i.id)).toContain(theirs);
    expect(gift().images).toHaveLength(6);
    vi.restoreAllMocks();
  });

  it("Remove numbers the rest 0..n-1, so a photo added after never shares a place (Opus F1)", async () => {
    const [a, b, c] = ids(await withPhotos(3));
    expect(await removePrizeImageAction(null, form({ prizeId: GIFT, imageId: a! }))).toMatchObject({ ok: true });
    expect(gift().images.map((i) => [i.id, i.sortOrder])).toEqual([
      [b, 0],
      [c, 1],
    ]);
    await savePrizeAction(null, form({ id: GIFT, type: "premium_gift", name: gift().name, pointCost: "100", isPublished: "on", imageUrl: "https://images.example.com/link.png" }));
    expect(gift().images.map((i) => i.sortOrder)).toEqual([0, 1, 2]);
  });

  it("the prize form trusts the bytes, not the browser's type: a PNG sent with no type saves (Neon F3)", async () => {
    const body = new Uint8Array(1000);
    body.set([0x89, 0x50, 0x4e, 0x47]);
    const untyped = new File([body], "photo", { type: "" });
    expect(await savePrizeAction(null, form({ id: GIFT, type: "premium_gift", name: gift().name, pointCost: "100", isPublished: "on", images: untyped }))).toMatchObject({ ok: true });
    expect(ctx.store.uploads.get(gift().images[0]!.storagePath!)?.contentType).toBe("image/png");
  });

  it("a description is cut at 2000 characters, never in the middle of an emoji (Opus F2)", async () => {
    await ctx.store.setPrizeDescription(GIFT, "🎁".repeat(2100));
    expect([...gift().description]).toHaveLength(2000);
    expect(gift().description.endsWith("🎁")).toBe(true);
  });
});

describe("review round 3 fixes", () => {
  it("re-saving the edit form with the same image link (still in the field) adds nothing, even at 6 photos (Grok F1)", async () => {
    const link = "https://images.example.com/front.png";
    const save = (name: string) => savePrizeAction(null, form({ id: GIFT, type: "premium_gift", name, pointCost: "100", isPublished: "on", imageUrl: link }));
    expect(await save("JBL Charge 6")).toMatchObject({ ok: true });
    await withPhotos(5);
    expect(gift().images).toHaveLength(6);
    expect(await save("JBL Charge 6 (renamed)")).toMatchObject({ ok: true });
    expect(gift().name).toBe("JBL Charge 6 (renamed)");
    expect(gift().images).toHaveLength(6);
    expect(gift().images.filter((i) => i.url === link)).toHaveLength(1);
  });
});
