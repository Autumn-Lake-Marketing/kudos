import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { DEFAULT_KUDOS_TYPES } from "@/lib/domain/default-types";
import { typeMessages } from "@/lib/kudos/types";
import { buildFakeData } from "@/lib/seed/fake-data";
import { FakeSlackClient } from "@/lib/slack/fake-client";

/**
 * Admin > Recognition > Kudos types (step 8): a type's messages, emoji and GIF words; its curated
 * GIFs (upload or a GIF link, alt text, on / off, order, remove); Settings > GIFs. Admins only.
 */

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ctx.store,
  getOwnerReader: () => ctx.store,
  getAdminDeps: async () => ({ store: ctx.store, slack: new FakeSlackClient() }),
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

const { saveKudosTypeAction } = await import("@/app/admin/recognition/actions");
const gifActions = await import("@/app/admin/recognition/gif-actions");
const { default: ListPage } = await import("@/app/admin/recognition/kudos-types/page");
const { default: EditPage } = await import("@/app/admin/recognition/kudos-types/[id]/page");
const { default: NewPage } = await import("@/app/admin/recognition/kudos-types/new/page");
const { default: SettingsPage } = await import("@/app/admin/settings/page");

const OWNER: SessionUser = { id: "u-owner", email: PLACEHOLDER_OWNER_EMAILS[0]!, emailVerified: true };
const MEMBER: SessionUser = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true };
const TEAMWORK = "kudos-type-teamwork";
const none = { ok: false, message: "" };
const visible = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

function form(fields: Record<string, string | File | string[]>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) for (const item of v) f.append(k, item);
    else f.set(k, v);
  }
  return f;
}
const gifFile = (bytes = 64, name = "high-five.gif") => new File([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...new Array(Math.max(0, bytes - 6)).fill(0)])], name, { type: "image/gif" });
const editPage = async (id = TEAMWORK) => renderToStaticMarkup(await EditPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
const typeGifs = () => ctx.store.listCuratedGifs({ kind: "type", typeId: TEAMWORK }, { includeInactive: true });

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  ctx.user = OWNER;
  vi.stubEnv("KUDOS_GIF_PROVIDER", "");
  vi.stubEnv("KLIPY_APP_KEY", "");
  vi.stubEnv("GIPHY_API_KEY", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the kudos type editor", () => {
  const base = { id: TEAMWORK, title: "Teamwork", emoji: "🤝", color: "#0E7490", permission: "all_members", isActive: "on" };

  it("saves the messages in order with the emoji and GIF words (one save); the next Slack form uses them", async () => {
    const res = await saveKudosTypeAction(none, form({ ...base, message: ["  Second wording first. ", "", "Then this one!"], gifKeywords: " high five, team " }));
    expect(res).toEqual({ ok: true, message: "Saved." });
    const saved = (await ctx.store.getKudosType(TEAMWORK))!;
    expect(typeMessages(saved)).toEqual(["Second wording first.", "Then this one!"]);
    expect(saved).toMatchObject({ emoji: "🤝", gifKeywords: "high five, team", isActive: true });
  });

  it("refuses fill-in blanks, too many messages, none at all, a long emoji or long GIF words, and saves nothing", async () => {
    const before = typeMessages((await ctx.store.getKudosType(TEAMWORK))!);
    expect(await saveKudosTypeAction(none, form({ ...base, message: ["Thanks for ___!"] }))).toEqual({ ok: false, message: "Looks like a fill-in blank. Write the full message." });
    expect(await saveKudosTypeAction(none, form({ ...base, message: ["Fine.", "Great job, {name}!"] }))).toEqual({ ok: false, message: "Message 2: Looks like a fill-in blank. Write the full message." });
    expect(await saveKudosTypeAction(none, form({ ...base, message: ["Thanks for helping with [project]."] }))).toMatchObject({ ok: false, message: /fill-in blank/ });
    expect(await saveKudosTypeAction(none, form({ ...base, message: ["1.", "2.", "3.", "4.", "5.", "6."] }))).toEqual({ ok: false, message: "Keep it to 5 messages or fewer." });
    expect(await saveKudosTypeAction(none, form({ ...base, message: ["  "] }))).toEqual({ ok: false, message: "Write at least one message." });
    expect(await saveKudosTypeAction(none, form({ ...base, message: ["x".repeat(1001)] }))).toEqual({ ok: false, message: "keep it to 1,000 characters or fewer." });
    expect(await saveKudosTypeAction(none, form({ ...base, emoji: "🎉".repeat(17), message: ["Ok."] }))).toEqual({ ok: false, message: "Use a single emoji." });
    expect(await saveKudosTypeAction(none, form({ ...base, gifKeywords: "w".repeat(101), message: ["Ok."] }))).toMatchObject({ ok: false });
    expect(typeMessages((await ctx.store.getKudosType(TEAMWORK))!)).toEqual(before);
  });

  it("a new type needs its card image and its messages; an inactive type isn't offered in Slack", async () => {
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])], "card.png", { type: "image/png" });
    await expect(saveKudosTypeAction(none, form({ title: "Launch day", emoji: "🛫", color: "#2A78D6", permission: "all_members", message: ["We shipped it. Thank you!"], image: png }))).rejects.toThrow(/REDIRECT:\/admin\/recognition\/kudos-types\//);
    const created = ctx.store.kudosTypes.find((t) => t.title === "Launch day")!;
    expect(typeMessages(created)).toEqual(["We shipped it. Thank you!"]);
    expect(created.isActive).toBe(false);
    expect((await ctx.store.listKudosTypes()).some((t) => t.id === created.id)).toBe(false);
  });

  it("the editor shows the messages to edit (add, remove, reorder), the help and privacy lines, GIF words and a live preview of the first message", async () => {
    const page = await editPage();
    const text = visible(page);
    for (const m of DEFAULT_KUDOS_TYPES[0]!.messages) expect(page).toContain(m.replace(/'/g, "&#x27;"));
    expect(text).toContain("Write the whole message: no blanks. People can edit it before sending.");
    expect(text).toContain("Don't include patient or private information in a kudos.");
    for (const words of ["Add a message", "Move up", "Move down", "Remove", "GIF search words", "Emoji", "Preview", "Curated GIFs", "Only upload GIFs we have the right to use.", "0 of 12"]) expect(text).toContain(words);
    expect(page.match(/name="message"/g)).toHaveLength(3);
    expect(page).toContain('class="kudos-card');
    const fresh = visible(renderToStaticMarkup(await NewPage()));
    expect(fresh).toContain("Add a kudos type");
    expect(fresh).toContain("Save the kudos type first, then add its GIFs.");
    expect(fresh).not.toContain("Curated GIFs");
  });

  it("the list shows emoji and title, how many messages and GIFs, Admins only and Active", async () => {
    await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, gif: gifFile(), alt: "High five" }));
    const text = visible(renderToStaticMarkup(await ListPage()));
    for (const words of ["🤝 Teamwork", "🌟 Shining star", "Messages", "GIFs", "Admins only", "Active", "Add a kudos type"]) expect(text, words).toContain(words);
    expect(text).toMatch(/🤝 Teamwork · built-in 3 1 Everyone Active/);
    expect(text).toMatch(/☕ Coffee's on me · built-in 2 None Everyone Active/);
    expect(text).not.toMatch(/Message templates|Admin → Templates/);
  });

  it("members can't open the pages or use any of the actions", async () => {
    ctx.user = MEMBER;
    await expect(ListPage()).rejects.toThrow(/REDIRECT:\/not-allowed/);
    await expect(saveKudosTypeAction(none, form({ ...base, message: ["Hi."] }))).rejects.toThrow(/Admin access required/);
    for (const action of [gifActions.addCuratedGifAction, gifActions.updateCuratedGifAction, gifActions.removeCuratedGifAction, gifActions.moveCuratedGifAction, gifActions.saveGifSettingsAction]) {
      await expect(action(none, form({ owner: TEAMWORK, id: "x", gif: gifFile() }))).rejects.toThrow(/Admin access required/);
    }
    expect(await typeGifs()).toEqual([]);
  });
});

describe("curated GIFs", () => {
  it("an upload is checked from its bytes (GIF, WebP, PNG or JPEG, up to 2 MB) and stored under gifs/ in the kudos-type-images bucket", async () => {
    expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, gif: gifFile(), alt: "  Two   people high-fiving " }))).toEqual({ ok: true, message: "GIF added." });
    const [gif] = await typeGifs();
    expect(gif).toMatchObject({ typeId: TEAMWORK, imageUrl: null, alt: "Two people high-fiving", isActive: true });
    expect(gif!.imagePath).toMatch(/^gifs\/[0-9a-f-]{36}\.gif$/);
    expect(ctx.store.uploads.get(`kudos-type-images/${gif!.imagePath}`)?.contentType).toBe("image/gif");
    // A file that only says it's a GIF.
    const fake = new File([new TextEncoder().encode("<svg onload=alert(1)>")], "x.gif", { type: "image/gif" });
    expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, gif: fake }))).toEqual({ ok: false, message: "GIFs must be PNG, JPEG, WebP or GIF." });
    expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, gif: gifFile(2 * 1024 * 1024 + 1) }))).toEqual({ ok: false, message: "The GIF must be 2 MB or smaller." });
    expect(await typeGifs()).toHaveLength(1);
  });

  it("or a GIF link: https, a .gif on GIPHY or KLIPY's media hosts only", async () => {
    expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, url: "https://media.giphy.com/media/abc/giphy.gif", alt: "Yay" }))).toMatchObject({ ok: true });
    for (const bad of ["http://media.giphy.com/media/abc/giphy.gif", "https://evil.example.com/x.gif", "https://media.giphy.com/media/abc/giphy.mp4", "javascript:alert(1)"]) {
      expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, url: bad })), bad).toEqual({ ok: false, message: "Use an https link to a .gif on GIPHY or KLIPY, or upload the file." });
    }
    expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, url: "https://media.giphy.com/a.gif", gif: gifFile() }))).toEqual({ ok: false, message: "Upload a file or paste a link, not both." });
    expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK }))).toEqual({ ok: false, message: "Pick a GIF to upload, or paste a GIF link." });
    expect(await gifActions.addCuratedGifAction(none, form({ owner: "kudos-type-nope", gif: gifFile() }))).toEqual({ ok: false, message: "That kudos type doesn't exist anymore." });
    expect((await typeGifs()).map((g) => g.imageUrl)).toEqual(["https://media.giphy.com/media/abc/giphy.gif"]);
  });

  it("at most 12 per type", async () => {
    for (let i = 0; i < 12; i += 1) expect((await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, gif: gifFile() })))?.ok).toBe(true);
    expect(await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, gif: gifFile() }))).toEqual({ ok: false, message: "There are already 12 GIFs here. Remove one first." });
    expect(visible(await editPage())).toContain("That's the most. Remove one to add another.");
  });

  it("alt text and on / off, Move up / down (the order Slack shows them in), Remove (the file stays)", async () => {
    for (const alt of ["One", "Two", "Three"]) await gifActions.addCuratedGifAction(none, form({ owner: TEAMWORK, gif: gifFile(), alt }));
    const [one, two, three] = await typeGifs();
    expect(await gifActions.updateCuratedGifAction(none, form({ owner: TEAMWORK, id: two!.id, alt: "Second, off" }))).toEqual({ ok: true, message: "Saved." });
    expect((await typeGifs())[1]).toMatchObject({ alt: "Second, off", isActive: false });
    expect((await ctx.store.listCuratedGifs({ kind: "type", typeId: TEAMWORK })).map((g) => g.id)).toEqual([one!.id, three!.id]);
    await gifActions.moveCuratedGifAction(none, form({ owner: TEAMWORK, id: three!.id, move: "up" }));
    expect((await typeGifs()).map((g) => g.alt)).toEqual(["One", "Three", "Second, off"]);
    await gifActions.moveCuratedGifAction(none, form({ owner: TEAMWORK, id: one!.id, move: "down" }));
    expect((await typeGifs()).map((g) => g.alt)).toEqual(["Three", "One", "Second, off"]);
    expect(await gifActions.moveCuratedGifAction(none, form({ owner: TEAMWORK, id: one!.id, move: "sideways" }))).toMatchObject({ ok: false });
    // Another type's GIF can't be touched through this type.
    expect(await gifActions.removeCuratedGifAction(none, form({ owner: "kudos-type-growth", id: one!.id }))).toMatchObject({ ok: true });
    expect(await typeGifs()).toHaveLength(3);
    await gifActions.removeCuratedGifAction(none, form({ owner: TEAMWORK, id: one!.id }));
    expect((await typeGifs()).map((g) => g.alt)).toEqual(["Three", "Second, off"]);
    expect(ctx.store.uploads.has(`kudos-type-images/${one!.imagePath!}`)).toBe(true);
    const page = visible(await editPage());
    expect(page).toContain("2 of 12");
  });
});

describe("Settings → GIFs", () => {
  it("every admin: the form's GIFs on / off, Match my message and the bot posts' switches; the status line never shows a key", async () => {
    let text = visible(renderToStaticMarkup(await SettingsPage()));
    for (const words of ["GIFs", "Using your curated GIFs (GIF service off)", "GIFs in the Give kudos form", "Match my message", "Weekly reminder post", "Weekly recap", "Challenge announcements", "GIFs for Kudos's own posts", "0 of 24"]) expect(text, words).toContain(words);

    vi.stubEnv("KUDOS_GIF_PROVIDER", "klipy");
    text = visible(renderToStaticMarkup(await SettingsPage()));
    expect(text).toContain("GIF service on but no key set: using your curated GIFs");
    vi.stubEnv("KLIPY_APP_KEY", "klipy-secret-key-123");
    const html = renderToStaticMarkup(await SettingsPage());
    expect(visible(html)).toContain("GIF service connected");
    expect(html).not.toContain("klipy-secret-key-123");
  });

  it("saving the switches (unchecked = off)", async () => {
    expect(await gifActions.saveGifSettingsAction(none, form({ matchMessage: "on", announce_reminder: "on", announce_surveys: "on" }))).toEqual({ ok: true, message: "Saved." });
    expect(await ctx.store.getGifSettings()).toEqual({
      gifsEnabled: false,
      matchMessage: true,
      announce: { recap: false, reminder: true, reminder_dm: false, celebrations: false, challenges: false, surveys: true },
      lastAnnouncementGifId: null,
    });
  });

  it("the bot posts' GIFs are managed the same way (owner 'announcement'), at most 24", async () => {
    expect(await gifActions.addCuratedGifAction(none, form({ owner: "announcement", gif: gifFile(), alt: "Confetti" }))).toEqual({ ok: true, message: "GIF added." });
    expect(await ctx.store.listCuratedGifs({ kind: "announcement" })).toMatchObject([{ typeId: null, alt: "Confetti" }]);
    expect(await typeGifs()).toEqual([]);
    expect(visible(renderToStaticMarkup(await SettingsPage()))).toContain("1 of 24");
  });
});
