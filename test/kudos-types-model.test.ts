import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { DEFAULT_KUDOS_TYPES, NEW_DEFAULT_TYPE_KEYS } from "@/lib/domain/default-types";
import type { KudosTypeSave } from "@/lib/data/store";
import {
  BUILTIN_KUDOS_TYPES,
  builtinKudosTypes,
  checkTypeMessages,
  looksLikeBlank,
  MAX_OPTION_TEXT,
  nextMessageIndex,
  parseKudosTypeForm,
  PLACEHOLDER_MESSAGE,
  typeMessages,
  typeOptionLabel,
  usableTypes,
} from "@/lib/kudos/types";
import { buildFakeData } from "@/lib/seed/fake-data";

/** Kudos types as one thing (step 3): the default types, the pure helpers and MemoryStore's mirror of the SQL. */

const root = path.join(import.meta.dirname, "..");
const OLD_TEMPLATE_IDS = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-00000000000${n}`);

describe("the default kudos types", () => {
  it("are fifteen, in dropdown order: the five that replace the old templates first, then the ten built-in cards", () => {
    expect(DEFAULT_KUDOS_TYPES.map((t) => t.title)).toEqual([
      "Teamwork",
      "Compassion",
      "Going the Extra Mile",
      "Integrity",
      "Growth",
      ...BUILTIN_KUDOS_TYPES.map((t) => t.title),
    ]);
    expect(DEFAULT_KUDOS_TYPES.map((t) => t.key).slice(0, 5)).toEqual([...NEW_DEFAULT_TYPE_KEYS]);
    expect(DEFAULT_KUDOS_TYPES.slice(0, 5).map((t) => t.legacyValueId)).toEqual(OLD_TEMPLATE_IDS);
    expect(DEFAULT_KUDOS_TYPES.slice(5).every((t) => t.legacyValueId === null)).toBe(true);
    // The ten cards keep their colour, art, permission and order.
    for (const [i, card] of BUILTIN_KUDOS_TYPES.entries()) {
      expect(DEFAULT_KUDOS_TYPES[i + 5]).toMatchObject({ key: card.key, color: card.color, image: card.image, permission: card.permission, sortOrder: i });
    }
    expect(DEFAULT_KUDOS_TYPES.slice(0, 5).map((t) => t.sortOrder)).toEqual([-5, -4, -3, -2, -1]);
    expect(new Set(DEFAULT_KUDOS_TYPES.map((t) => t.title.toLowerCase())).size).toBe(15);
    expect(DEFAULT_KUDOS_TYPES.filter((t) => t.permission === "admins_only").map((t) => t.key)).toEqual(["shining-star"]);
  });

  it("each has an emoji, its own simple SVG art, 2 or 3 messages and short GIF words", () => {
    for (const t of DEFAULT_KUDOS_TYPES) {
      expect(t.emoji, t.key).not.toBe("");
      expect([...t.emoji].length, t.key).toBeLessThanOrEqual(16);
      expect(t.gifKeywords.length, t.key).toBeLessThanOrEqual(100);
      expect(t.messages.length, t.key).toBeGreaterThanOrEqual(2);
      expect(t.messages.length, t.key).toBeLessThanOrEqual(3);
      expect(existsSync(path.join(root, "public", t.image)), t.image).toBe(true);
      const svg = readFileSync(path.join(root, "public", t.image), "utf8");
      expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 256 256"/);
      expect(svg).not.toMatch(/<image|<text|href=|base64|<script/i);
    }
  });

  it("no default message contains a blank or a name, and each is a whole message the form can hold", () => {
    const firstNames = buildFakeData().people.map((p) => p.displayName);
    expect(firstNames.length).toBeGreaterThan(5);
    for (const t of DEFAULT_KUDOS_TYPES) {
      expect(checkTypeMessages(t.messages), t.key).toEqual({ ok: true, messages: [...t.messages] });
      for (const m of t.messages) {
        expect(looksLikeBlank(m), m).toBe(false);
        expect(m).not.toMatch(/_{2,}|\[|\]|\{|\}|<@|@\w|\bname\b|TBD|XXX|\.\.\./i);
        for (const name of firstNames) expect(m, `${t.key} names ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`));
        expect(m.length).toBeLessThanOrEqual(1000);
        expect(m).toBe(m.trim());
        expect(m).toMatch(/[.!]$/);
      }
    }
  });
});

describe("kudos type helpers (pure)", () => {
  it("typeOptionLabel(): emoji and title, at most 75 characters, never half an emoji", () => {
    expect(typeOptionLabel({ emoji: "🤝", title: "Teamwork" })).toBe("🤝 Teamwork");
    expect(typeOptionLabel({ emoji: "", title: "Plain" })).toBe("Plain");
    expect(typeOptionLabel({ emoji: " 🌱 ", title: " Growth " })).toBe("🌱 Growth");
    const long = typeOptionLabel({ emoji: "🎉", title: `${"a".repeat(72)}🎉🎉` });
    expect(long.length).toBeLessThanOrEqual(MAX_OPTION_TEXT);
    expect(long).toBe(`🎉 ${"a".repeat(72)}`);
  });

  it("nextMessageIndex(): cycles through the messages and starts over; one or none stays at 0", () => {
    expect(nextMessageIndex(0, 3)).toBe(1);
    expect(nextMessageIndex(1, 3)).toBe(2);
    expect(nextMessageIndex(2, 3)).toBe(0);
    expect(nextMessageIndex(0, 1)).toBe(0);
    expect(nextMessageIndex(0, 0)).toBe(0);
    // The type lost messages since (or the index is junk): back to the first.
    expect(nextMessageIndex(4, 2)).toBe(0);
    expect(nextMessageIndex(-1, 2)).toBe(0);
    expect(nextMessageIndex(Number.NaN, 2)).toBe(0);
  });

  it("typeMessages(): in order, trimmed, empty ones left out", () => {
    expect(typeMessages({ messages: [{ id: "b", body: " Two. ", sortOrder: 1 }, { id: "a", body: "One.", sortOrder: 0 }, { id: "c", body: "  ", sortOrder: 2 }] })).toEqual(["One.", "Two."]);
  });

  it("looksLikeBlank(): ___, [like this] and {like this} are blanks; ordinary punctuation isn't", () => {
    for (const blank of ["Thanks for ___!", "Thanks for helping with [project].", "Great work, {name}!", "You rock {}", "Our [ ] list", "a____b"]) expect(looksLikeBlank(blank), blank).toBe(true);
    for (const fine of ["Thanks for the help!", "snake_case and __init__ files", "Score: 10/10 (wow)", "Ok :) see you"]) expect(looksLikeBlank(fine), fine).toBe(false);
  });

  it("checkTypeMessages(): 1–5 whole messages, at most 1,000 characters each, no blanks; empty boxes are left out", () => {
    expect(checkTypeMessages(["  One.\r\nTwo lines.  ", "", "   "])).toEqual({ ok: true, messages: ["One.\nTwo lines."] });
    expect(checkTypeMessages([])).toEqual({ ok: false, message: "Write at least one message." });
    expect(checkTypeMessages(["", " "])).toEqual({ ok: false, message: "Write at least one message." });
    expect(checkTypeMessages(["1", "2", "3", "4", "5"])).toMatchObject({ ok: true });
    expect(checkTypeMessages(["1", "2", "3", "4", "5", "6"])).toEqual({ ok: false, message: "Keep it to 5 messages or fewer." });
    expect(checkTypeMessages(["x".repeat(1000)])).toMatchObject({ ok: true });
    expect(checkTypeMessages(["x".repeat(1001)])).toEqual({ ok: false, message: "keep it to 1,000 characters or fewer." });
    expect(checkTypeMessages(["Thanks for ___."])).toEqual({ ok: false, message: PLACEHOLDER_MESSAGE });
    expect(checkTypeMessages(["Fine.", "Thanks, {name}!"])).toEqual({ ok: false, message: `Message 2: ${PLACEHOLDER_MESSAGE}` });
    expect(PLACEHOLDER_MESSAGE).toBe("Looks like a fill-in blank. Write the full message.");
  });

  it("parseKudosTypeForm(): messages in order, an emoji of at most 16 characters, GIF words of at most 100", () => {
    const form = (fields: Record<string, string>, messages: string[] = ["Thanks!"]) => parseKudosTypeForm((n) => fields[n] ?? "", (n) => (n === "message" ? messages : []));
    const base = { title: "Launch day", color: "#2A78D6", permission: "all_members", isActive: "on" };
    expect(form({ ...base, emoji: " 🛫 ", gifKeywords: "  launch   rocket " }, ["First.", "", "Second."])).toEqual({
      ok: true,
      input: { title: "Launch day", color: "#2A78D6", permission: "all_members", isActive: true, emoji: "🛫", gifKeywords: "launch rocket", messages: ["First.", "Second."] },
    });
    expect(form({ ...base, emoji: "🎉".repeat(17) })).toEqual({ ok: false, message: "Use a single emoji." });
    expect(form({ ...base, gifKeywords: "w".repeat(101) })).toEqual({ ok: false, message: "Keep the GIF search words to 100 characters or fewer." });
    expect(form(base, [])).toEqual({ ok: false, message: "Write at least one message." });
    expect(form(base, ["Thanks for [thing]."])).toEqual({ ok: false, message: PLACEHOLDER_MESSAGE });
  });

  it("builtinKudosTypes(): the fifteen with their messages; members never get the admins-only one", () => {
    const types = builtinKudosTypes();
    expect(types).toHaveLength(15);
    expect(types[0]).toMatchObject({ id: "kudos-type-teamwork", emoji: "🤝", legacyValueId: OLD_TEMPLATE_IDS[0], gifKeywords: "teamwork, high five" });
    expect(typeMessages(types[0]!)).toEqual([...DEFAULT_KUDOS_TYPES[0]!.messages]);
    expect(usableTypes(types, false).map((t) => t.title).slice(0, 6)).toEqual(["Teamwork", "Compassion", "Going the Extra Mile", "Integrity", "Growth", "Above and beyond"]);
    expect(usableTypes(types, false).some((t) => t.builtinKey === "shining-star")).toBe(false);
  });
});

describe("MemoryStore mirrors the kudos types and GIFs SQL", () => {
  const input = (extra: Partial<KudosTypeSave> = {}): KudosTypeSave => ({
    title: "Launch day",
    color: "#2A78D6",
    permission: "all_members",
    isActive: true,
    emoji: "🛫",
    gifKeywords: "launch",
    messages: ["We shipped it.", "What a launch."],
    actor: "owner@example.com",
    ...extra,
  });

  it("starts with the fifteen default types and their messages", async () => {
    const store = new MemoryStore();
    const types = await store.listKudosTypes();
    expect(types.map((t) => t.builtinKey)).toEqual(DEFAULT_KUDOS_TYPES.map((t) => t.key));
    expect(types.every((t) => t.messages.length >= 2)).toBe(true);
  });

  it("saveKudosType(): the type and its messages together; 0 or 6 messages, a used title or a long emoji change nothing", async () => {
    const store = new MemoryStore();
    const saved = await store.saveKudosType(null, input());
    expect(saved).toMatchObject({ title: "Launch day", emoji: "🛫", gifKeywords: "launch", legacyValueId: null, createdBy: "owner@example.com" });
    expect(typeMessages(saved)).toEqual(["We shipped it.", "What a launch."]);
    expect(saved.sortOrder).toBe(10);
    const edited = await store.saveKudosType(saved.id, input({ messages: ["  Only one.  "], emoji: "" }));
    expect(typeMessages(edited)).toEqual(["Only one."]);
    expect(edited.emoji).toBe("");
    await expect(store.saveKudosType(saved.id, input({ messages: [] }))).rejects.toThrow(/1 to 5 messages/);
    await expect(store.saveKudosType(saved.id, input({ messages: ["1", "2", "3", "4", "5", "6"] }))).rejects.toThrow(/1 to 5 messages/);
    await expect(store.saveKudosType(saved.id, input({ title: "big WIN" }))).rejects.toThrow(/kudos_types_title_idx/);
    await expect(store.saveKudosType(saved.id, input({ emoji: "🎉".repeat(17) }))).rejects.toThrow(/check constraint/);
    await expect(store.saveKudosType(saved.id, input({ messages: ["x".repeat(1001)] }))).rejects.toThrow(/check constraint/);
    expect(typeMessages((await store.getKudosType(saved.id))!)).toEqual(["Only one."]);
  });

  it("setKudosGif(): the giver only, https only, known providers, once", async () => {
    const store = MemoryStore.fromFakeData(buildFakeData(), new Date());
    const kudos = store.kudos[0]!;
    const gif = { provider: "curated" as const, id: "g1", url: "https://example.supabase.co/storage/v1/object/public/kudos-type-images/gifs/a.gif", previewUrl: null, alt: "High five" };
    await expect(store.setKudosGif({ kudosId: kudos.id, giverId: kudos.recipientIds[0]!, gif })).rejects.toThrow(/Only the person who gave/);
    await expect(store.setKudosGif({ kudosId: kudos.id, giverId: kudos.giverId, gif: { ...gif, url: "http://example.com/a.gif" } })).rejects.toThrow(/check constraint/);
    await expect(store.setKudosGif({ kudosId: kudos.id, giverId: kudos.giverId, gif: { ...gif, provider: "tenor" as "curated" } })).rejects.toThrow(/check constraint/);
    expect(await store.setKudosGif({ kudosId: kudos.id, giverId: kudos.giverId, gif })).toEqual({ set: true });
    expect(await store.setKudosGif({ kudosId: kudos.id, giverId: kudos.giverId, gif: { ...gif, id: "g2" } })).toEqual({ set: false });
    expect(store.kudos[0]!.gif).toEqual(gif);
  });

  it("curated GIFs: per type or the bot posts' pool, at most 12 per type, exact reorder, removal of the row only", async () => {
    const store = new MemoryStore();
    const teamwork = { kind: "type" as const, typeId: "kudos-type-teamwork" };
    const pool = { kind: "announcement" as const };
    const added = [];
    for (let i = 0; i < 12; i += 1) added.push(await store.addCuratedGif(teamwork, { imagePath: `gifs/g${i}.gif`, imageUrl: null, alt: `GIF ${i}`, actor: "a@example.com" }));
    await expect(store.addCuratedGif(teamwork, { imagePath: "gifs/more.gif", imageUrl: null, alt: "", actor: "a@example.com" })).rejects.toThrow(/up to 12 GIFs/);
    await expect(store.addCuratedGif(pool, { imagePath: null, imageUrl: "http://example.com/x.gif", alt: "", actor: "a@example.com" })).rejects.toThrow(/check constraint/);
    await expect(store.addCuratedGif(pool, { imagePath: "types/x.gif", imageUrl: null, alt: "", actor: "a@example.com" })).rejects.toThrow(/check constraint/);
    await expect(store.addCuratedGif({ kind: "type", typeId: "nope" }, { imagePath: "gifs/x.gif", imageUrl: null, alt: "", actor: "a@example.com" })).rejects.toThrow(/doesn't exist/);
    const party = await store.addCuratedGif(pool, { imagePath: null, imageUrl: "/kudos-gifs/confetti.gif", alt: "Confetti", actor: "a@example.com" });
    expect(party.typeId).toBeNull();
    expect((await store.listCuratedGifs(teamwork)).map((g) => g.alt).slice(0, 3)).toEqual(["GIF 0", "GIF 1", "GIF 2"]);
    expect(await store.listCuratedGifs(pool)).toHaveLength(1);
    expect((await store.curatedGifCounts()).get("kudos-type-teamwork")).toBe(12);

    await store.updateCuratedGif(teamwork, added[0]!.id, { isActive: false, alt: "  Off one " });
    expect((await store.listCuratedGifs(teamwork)).map((g) => g.id)).not.toContain(added[0]!.id);
    expect((await store.listCuratedGifs(teamwork, { includeInactive: true }))[0]).toMatchObject({ alt: "Off one", isActive: false });
    // The pool's GIF isn't the type's (and the other way around).
    await expect(store.updateCuratedGif(teamwork, party.id, { alt: "x" })).rejects.toThrow(/isn't there/);

    const reversed = [...added].reverse().map((g) => g.id);
    await store.reorderCuratedGifs(teamwork, reversed);
    expect((await store.listCuratedGifs(teamwork, { includeInactive: true })).map((g) => g.id)).toEqual(reversed);
    await expect(store.reorderCuratedGifs(teamwork, reversed.slice(1))).rejects.toThrow(/exactly/);
    await expect(store.reorderCuratedGifs(teamwork, [...reversed.slice(1), party.id])).rejects.toThrow(/exactly/);

    await store.uploadKudosTypeImage("gifs/g1.gif", new Blob([new Uint8Array([71, 73, 70])]), "image/gif");
    await store.removeCuratedGif(teamwork, added[1]!.id);
    expect((await store.listCuratedGifs(teamwork, { includeInactive: true })).map((g) => g.id)).not.toContain(added[1]!.id);
    // The stored file stays (a kudos already posted with it keeps its picture).
    expect(store.uploads.has("kudos-type-images/gifs/g1.gif")).toBe(true);
    expect(store.curatedGifUrl({ imagePath: null, imageUrl: "/kudos-gifs/confetti.gif" })).toBe("/kudos-gifs/confetti.gif");
  });

  it("GIF settings: everything on by default; a patch keeps the rest; the last announcement GIF is remembered", async () => {
    const store = new MemoryStore();
    expect(await store.getGifSettings()).toEqual({
      gifsEnabled: true,
      matchMessage: true,
      announce: { recap: true, reminder: true, reminder_dm: true, celebrations: true, challenges: true, surveys: true },
      lastAnnouncementGifId: null,
    });
    const saved = await store.saveGifSettings({ gifsEnabled: false, announce: { recap: false } as never });
    expect(saved).toMatchObject({ gifsEnabled: false, matchMessage: true, announce: { recap: false, reminder: true } });
    await store.setLastAnnouncementGif("gif-1");
    expect((await store.getGifSettings()).lastAnnouncementGifId).toBe("gif-1");
  });
});
