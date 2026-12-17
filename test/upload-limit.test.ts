/**
 * The upload body limit: Next's server actions accept 1 MB by default, which a single 1.5 MB photo
 * already went over. next.config.ts raises it to 4 MB (under Vercel's ~4.5 MB request cap) and
 * the forms keep the photos of one request under MAX_UPLOAD_BYTES_PER_REQUEST. Fake files and
 * MemoryStore only; nothing is uploaded anywhere.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { MAX_UPLOAD_BYTES_PER_REQUEST, UPLOAD_TOO_BIG_TEXT } from "@/lib/points/prize-photos";
import { buildFakeData } from "@/lib/seed/fake-data";
import nextConfig from "../next.config";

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
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const actions = await import("@/app/admin/points-actions");

const MB = 1024 * 1024;
const ADMIN: SessionUser = { id: "u-admin", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
/** A JPEG-looking file of `bytes` bytes (the JPEG start bytes, then padding). */
const jpeg = (bytes: number, name = "photo.jpg") => {
  const body = new Uint8Array(bytes);
  body.set([0xff, 0xd8, 0xff, 0xe0]);
  return new File([body], name, { type: "image/jpeg" });
};

function form(fields: Record<string, string | File | File[]>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const value of Array.isArray(v) ? v : [v]) fd.append(k, value);
  return fd;
}

/** The bytes the browser would send for this form (multipart, with boundaries). */
const bodyBytes = async (fd: FormData) => (await new Response(fd).arrayBuffer()).byteLength;

/** "4mb" → bytes, the way Next reads a size limit. */
const sizeOf = (limit: string) => {
  const m = /^(\d+(?:\.\d+)?)(kb|mb)$/i.exec(limit)!;
  return Number(m[1]) * (m[2]!.toLowerCase() === "mb" ? MB : 1024);
};

const gift = () => ctx.store.prizes.find((p) => p.name === "Desk lamp")!;
const editForm = (images: File[]) =>
  form({ id: gift().id, type: "custom", name: "Desk lamp", category: "experiences", pointCost: "300", isPublished: "on", images });

beforeEach(async () => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.user = ADMIN;
  await ctx.store.savePrize(null, { type: "custom", category: "experiences", name: "Desk lamp", description: "", brand: null, pointCost: 300, stock: null, isPublished: true, denominations: [], variants: [] });
});

describe("the server action body limit", () => {
  it("is raised to 4 MB in next.config.ts (the key for the installed Next), under Vercel's ~4.5 MB", () => {
    const limit = (nextConfig.experimental?.serverActions as { bodySizeLimit?: string } | undefined)?.bodySizeLimit;
    expect(limit).toBe("4mb");
    expect(sizeOf(limit!)).toBeLessThan(4.5 * 1000 * 1000);
    expect(MAX_UPLOAD_BYTES_PER_REQUEST).toBeLessThan(sizeOf(limit!));
  });

  it("a 1.5 MB photo saves (its request is over the old 1 MB default and under the new limit)", async () => {
    const fd = editForm([jpeg(1.5 * MB)]);
    const size = await bodyBytes(fd);
    expect(size).toBeGreaterThan(1 * MB);
    expect(size).toBeLessThan(sizeOf("4mb"));
    expect(await actions.savePrizeAction(null, fd)).toMatchObject({ ok: true });
    expect(gift().images).toHaveLength(1);
    expect(ctx.store.uploads.get(gift().images[0]!.storagePath!)?.data.byteLength).toBe(1.5 * MB);
  });

  it("a 3-photo, about 3 MB save succeeds in one request under the limit", async () => {
    const fd = editForm([jpeg(1 * MB, "a.jpg"), jpeg(1 * MB, "b.jpg"), jpeg(1 * MB, "c.jpg")]);
    expect(await bodyBytes(fd)).toBeLessThan(sizeOf("4mb"));
    expect(await actions.savePrizeAction(null, fd)).toMatchObject({ ok: true });
    expect(gift().images).toHaveLength(3);
    expect(gift().images.every((i) => i.storagePath && ctx.store.uploads.get(i.storagePath)?.contentType === "image/jpeg")).toBe(true);
  });

  it("more photo bytes than one request may carry are refused before anything is uploaded", async () => {
    const result = await actions.savePrizeAction(null, editForm([jpeg(2 * MB, "a.jpg"), jpeg(2 * MB, "b.jpg")]));
    expect(result).toEqual({ ok: false, message: UPLOAD_TOO_BIG_TEXT });
    expect(ctx.store.uploads.size).toBe(0);
    expect(gift().images).toHaveLength(0);
  });

  it("a file that isn't really an image is refused, whatever type the browser claimed", async () => {
    const fake = new File([new Uint8Array(1000)], "photo.jpg", { type: "image/jpeg" });
    const result = await actions.savePrizeAction(null, editForm([fake]));
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("PNG, JPEG, WebP or GIF") });
    expect(ctx.store.uploads.size).toBe(0);
  });
});

describe("the prize form's photo picker (checked before the form is sent)", async () => {
  const { pickedFilesProblem } = await import("@/components/admin/PhotoFileInput");
  it("lets a 1.5 MB photo or three 1 MB photos through, and stops what one request can't carry", () => {
    expect(pickedFilesProblem([{ name: "a.jpg", size: 1.5 * MB }], 6)).toBeNull();
    expect(pickedFilesProblem([1, 2, 3].map((n) => ({ name: `${n}.jpg`, size: 1 * MB })), 6)).toBeNull();
    expect(pickedFilesProblem([{ name: "a.jpg", size: 2 * MB }, { name: "b.jpg", size: 2 * MB }], 6)).toBe(UPLOAD_TOO_BIG_TEXT);
    expect(pickedFilesProblem([{ name: "big.jpg", size: 3 * MB }], 6)).toMatch(/big\.jpg: each image must be 2 MB or smaller/);
    expect(pickedFilesProblem([1, 2, 3, 4, 5].map((n) => ({ name: `${n}.jpg`, size: 1000 })), 6)).toMatch(/up to 4 photos at a time/);
    expect(pickedFilesProblem([1, 2].map((n) => ({ name: `${n}.jpg`, size: 1000 })), 1)).toMatch(/up to 1 photo at a time/);
    expect(pickedFilesProblem([{ name: "a.jpg", size: 1000 }], 0)).toMatch(/up to 6 photos/);
  });
});
