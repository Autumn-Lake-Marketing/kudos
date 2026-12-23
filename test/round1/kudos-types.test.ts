import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { BUILTIN_KUDOS_TYPES, builtinKudosTypes, canUseType, cardHeadline, KUDOS_TYPE_COLORS, parseKudosTypeForm, textColorFor, usableTypes } from "@/lib/kudos/types";
import { readFileSync } from "node:fs";
import path from "node:path";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getAdminDeps: async () => ({ store: ctx.store, slack: null }), getPointsWriter: async () => ctx.store }));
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

const { saveKudosTypeAction } = await import("@/app/admin/recognition/actions");
const { default: ListPage } = await import("@/app/admin/recognition/kudos-types/page");
const { default: EditPage } = await import("@/app/admin/recognition/kudos-types/[id]/page");
const { default: NewPage } = await import("@/app/admin/recognition/kudos-types/new/page");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MEMBER: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
const png = (bytes: number, type = "image/png") => new File([new Uint8Array(bytes)], "card.png", { type });
const form = (fields: Record<string, string | File>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
/** Every type has at least one prewritten message (the kudos types and GIFs build). */
const save = (fields: Record<string, string | File>) => saveKudosTypeAction({ ok: false, message: "" }, form({ message: "Thanks for the launch!", ...fields }));

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  ctx.store.kudosTypes = builtinKudosTypes();
  ctx.user = OWNER;
});

describe("kudos type rules (pure)", () => {
  it("our own palette of 12 and readable text on every colour", () => {
    expect(KUDOS_TYPE_COLORS).toHaveLength(12);
    expect(textColorFor("#FFFFFF")).toBe("#141414");
    expect(textColorFor("#F2E55C")).toBe("#141414");
    expect(textColorFor("#5B45C9")).toBe("#ffffff");
    expect(textColorFor("#4D6575")).toBe("#ffffff");
    expect(textColorFor("nope")).toBe("#ffffff");
  });

  it("members get everyone cards; admins get all; inactive never", () => {
    const types = builtinKudosTypes();
    expect(usableTypes(types, false).map((t) => t.builtinKey)).not.toContain("shining-star");
    expect(usableTypes(types, true).map((t) => t.builtinKey)).toContain("shining-star");
    expect(canUseType({ isActive: false, permission: "all_members" }, true)).toBe(false);
  });

  it("the headline is the first line, plain text, clipped without splitting an emoji", () => {
    expect(cardHeadline("Shipped the launch &amp; more!\nSecond line")).toBe("Shipped the launch & more!");
    expect(cardHeadline("<@U1> nailed it", new Map([["U1", { displayName: "Alice" }]]))).toBe("@Alice nailed it");
    const long = `${"a".repeat(88)}🎉🎉🎉`;
    expect(cardHeadline(long)).toBe(`${"a".repeat(88)}🎉…`);
    expect(cardHeadline("\n\n")).toBe("");
  });

  it("parses the editor form", () => {
    const read = (f: Record<string, string>) => (n: string) => f[n] ?? "";
    // A type is also its prewritten messages (and an emoji and GIF words), since the kudos types and GIFs build.
    expect(parseKudosTypeForm(read({ title: "  Big   day ", color: "#5b45c9", permission: "admins_only", isActive: "on", message: "What a day. Thank you!" }))).toEqual({
      ok: true,
      input: { title: "Big day", color: "#5B45C9", permission: "admins_only", isActive: true, emoji: "", gifKeywords: "", messages: ["What a day. Thank you!"] },
    });
    expect(parseKudosTypeForm(read({ title: "x", color: "#5B45C9", customColor: "#abcdef", permission: "all_members", message: "Thanks!" }))).toMatchObject({ ok: true, input: { color: "#ABCDEF", isActive: false } });
    expect(parseKudosTypeForm(read({ title: "", color: "#5B45C9", permission: "all_members" }))).toMatchObject({ ok: false });
    expect(parseKudosTypeForm(read({ title: "a".repeat(41), color: "#5B45C9", permission: "all_members" }))).toMatchObject({ ok: false });
    expect(parseKudosTypeForm(read({ title: "ok", color: "red", permission: "all_members" }))).toMatchObject({ ok: false });
    expect(parseKudosTypeForm(read({ title: "ok", color: "#5B45C9", permission: "everyone" }))).toMatchObject({ ok: false });
  });

  it("the built-in art is our own simple SVG (no embedded images or text from elsewhere)", () => {
    for (const t of BUILTIN_KUDOS_TYPES) {
      const svg = readFileSync(path.join(import.meta.dirname, "..", "..", "public", t.image), "utf8");
      expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 256 256"/);
      expect(svg).not.toMatch(/<image|<text|href=|base64|<script/i);
    }
  });
});

describe("Admin > Recognition > Kudos types", () => {
  it("lists the cards with permission and status; the editor shows a live preview card", async () => {
    const list = renderToStaticMarkup(await ListPage());
    expect(list).toContain("Above and beyond");
    expect(list).toContain("Admins only");
    const page = renderToStaticMarkup(await NewPage());
    expect(page).toContain("Your message goes here");
    expect(page).toContain('class="kudos-card');
    for (const c of KUDOS_TYPE_COLORS) expect(page).toContain(c.hex);
    const edit = renderToStaticMarkup(await EditPage({ params: Promise.resolve({ id: "kudos-type-big-win" }), searchParams: Promise.resolve({}) }));
    expect(edit).toContain("/kudos-types/trophy.svg");
  });

  it("creates with an uploaded image (2 MB, images only), edits keeping the image, refuses duplicates", async () => {
    expect(await save({ title: "Launch day", color: "#2A78D6", permission: "all_members", isActive: "on" })).toMatchObject({ ok: false, message: "Add a square image for the card." });
    expect(await save({ title: "Launch day", color: "#2A78D6", permission: "all_members", image: png(2 * 1024 * 1024 + 1) })).toMatchObject({ ok: false, message: "The image must be 2 MB or smaller." });
    expect(await save({ title: "Launch day", color: "#2A78D6", permission: "all_members", image: png(100, "image/svg+xml") })).toMatchObject({ ok: false });
    await expect(save({ title: "Launch day", color: "#2A78D6", permission: "all_members", isActive: "on", image: png(1000) })).rejects.toThrow(/REDIRECT:\/admin\/recognition\/kudos-types\//);
    const created = ctx.store.kudosTypes.find((t) => t.title === "Launch day")!;
    expect(created).toMatchObject({ color: "#2A78D6", permission: "all_members", isActive: true, imageUrl: null, createdBy: OWNER.email });
    expect(created.imagePath).toMatch(/^types\/[0-9a-f-]{36}\.png$/);
    expect(ctx.store.kudosTypeImageUrl(created)).toMatch(/^data:image\/png;base64,/);
    expect(await save({ id: created.id, title: "Launch week", color: "#2A78D6", permission: "admins_only" })).toMatchObject({ ok: true });
    expect(ctx.store.kudosTypes.find((t) => t.id === created.id)).toMatchObject({ title: "Launch week", permission: "admins_only", isActive: false, imagePath: created.imagePath });
    expect(await save({ id: created.id, title: "big win", color: "#2A78D6", permission: "all_members" })).toMatchObject({ ok: false, message: "There's already a kudos type with that title." });
  });

  it("members can't open or save it", async () => {
    ctx.user = MEMBER;
    await expect(ListPage()).rejects.toThrow(/REDIRECT:\/not-allowed/);
    await expect(save({ title: "Sneaky", color: "#000000", permission: "all_members", image: png(10) })).rejects.toThrow(/Admin access required/);
  });
});
