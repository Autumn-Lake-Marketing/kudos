import { renderHtml } from "./render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore } from "@/lib/data/memory-store";
import { FEED_WINDOW, listWindow, MINE_WINDOW, shownCount, showMoreHref } from "@/lib/home/feed";
import { buildFakeData } from "@/lib/seed/fake-data";

const ctx = vi.hoisted(() => ({
  user: null as SessionUser | null,
  store: null as unknown as MemoryStore,
}));

vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { default: HomePage } = await import("@/app/page");

const data = buildFakeData();
const MAYA = "maya.cohen@example.com";
const home = async (params: Record<string, string> = {}) =>
  await renderHtml(HomePage({ searchParams: Promise.resolve(params) }));
const count = (page: string, prefix: string) => (page.match(new RegExp(`<li class="kudos-item" id="${prefix}-\\d+"`, "g")) ?? []).length;
const amp = (href: string) => href.replace(/&/g, "&amp;");

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(data, new Date(), { kudosChannelId: "C0KUDOS" });
  ctx.user = { id: "u-maya", email: MAYA, emailVerified: true };
});

describe("shownCount (the ?feed= param)", () => {
  const opts = { initial: 8, step: 8, max: 40 };

  it("starts at the initial count for anything missing, junk or too small", () => {
    for (const raw of [undefined, "", "abc", "-3", "0", "5", "8", "NaN", "Infinity"]) expect(shownCount(raw, opts), String(raw)).toBe(8);
  });

  it("takes a whole number up to the cap", () => {
    expect(shownCount("16", opts)).toBe(16);
    expect(shownCount("16.9", opts)).toBe(16);
    expect(shownCount(["24", "8"], opts)).toBe(24);
    expect(shownCount("999", opts)).toBe(40);
  });
});

describe("listWindow", () => {
  const opts = { initial: 8, step: 8, max: 20 };
  const items = (n: number) => Array.from({ length: n }, (_, i) => i);

  it("shows the first page and offers the next one only when there is more", () => {
    expect(listWindow(items(9), 8, opts)).toEqual({ items: items(8), next: 16 });
    expect(listWindow(items(8), 8, opts)).toEqual({ items: items(8), next: null });
    expect(listWindow(items(3), 8, opts)).toEqual({ items: items(3), next: null });
    expect(listWindow([], 8, opts)).toEqual({ items: [], next: null });
  });

  it("never asks for more than the cap, and stops at it", () => {
    expect(listWindow(items(30), 16, opts).next).toBe(20);
    expect(listWindow(items(30), 20, opts)).toEqual({ items: items(20), next: null });
  });

  it("the home page lists start short", () => {
    expect(FEED_WINDOW.initial).toBeGreaterThanOrEqual(8);
    expect(FEED_WINDOW.initial).toBeLessThanOrEqual(10);
    expect(MINE_WINDOW.initial).toBeLessThan(FEED_WINDOW.initial);
  });
});

describe("showMoreHref", () => {
  it("changes one list's count, keeps the others, and jumps to the first new item", () => {
    expect(showMoreHref({}, "feed", 16, "feed-9")).toBe("/?feed=16#feed-9");
    expect(showMoreHref({ feed: "16", received: "8", given: undefined }, "received", 13, "received-9")).toBe(
      "/?feed=16&received=13#received-9",
    );
    expect(showMoreHref({ feed: "16" }, "feed", 24)).toBe("/?feed=24");
  });
});

describe("home page lists", () => {
  it("the team feed shows 8 at first, with a Show more link that keeps the page in place", async () => {
    expect((await ctx.store.listKudos()).length).toBeGreaterThan(FEED_WINDOW.initial);
    const page = await home();
    expect(count(page, "feed")).toBe(FEED_WINDOW.initial);
    expect(page).toContain(`href="/?feed=16#feed-9"`);
    expect(page).toMatch(/Show more <span class="visually-hidden">from the team feed<\/span>/);
  });

  it("Show more grows the feed and the next link asks for more again", async () => {
    const page = await home({ feed: "16" });
    expect(count(page, "feed")).toBe(16);
    expect(page).toContain(`id="feed-9"`);
    expect(page).toContain(`href="/?feed=24#feed-17"`);
  });

  it("no Show more once everything is shown", async () => {
    const total = (await ctx.store.listKudos()).length;
    const page = await home({ feed: String(total) });
    expect(count(page, "feed")).toBe(total);
    expect(page).not.toContain("from the team feed</span>");
  });

  it("your kudos start at 3 each, beside the feed, each with its own Show more", async () => {
    const maya = ctx.store.people.find((p) => p.email === MAYA)!;
    const mine = await ctx.store.listKudos({ personId: maya.id });
    const received = mine.filter((k) => k.recipientIds.includes(maya.id)).length;
    expect(received).toBeGreaterThan(MINE_WINDOW.initial);
    const page = await home({ feed: "16" });
    expect(page).toMatch(/<div class="home-columns"><aside class="home-side" aria-label="Your kudos">/);
    expect(count(page, "received")).toBe(MINE_WINDOW.initial);
    // Show more on your list keeps the feed where it was.
    expect(page).toContain(`href="${amp("/?feed=16&received=8#received-4")}"`);
    expect(count(await home({ received: "8" }), "received")).toBe(Math.min(8, received));
  });

  it("keeps the empty states", async () => {
    ctx.store.kudos = [];
    const page = await home();
    expect(page).toContain("No kudos yet. They&#x27;ll show up here.");
    expect(page).toContain("You haven&#x27;t given kudos yet. Try /kudos in Slack!");
    expect(page).toContain("No kudos yet. Be the first with /kudos in Slack.");
    expect(page).not.toContain("Show more");
  });

  it("someone who isn't in the directory sees just the feed, full width", async () => {
    ctx.user = { id: "u-new", email: "new.person@example.com", emailVerified: true };
    const page = await home();
    expect(page).not.toContain("home-columns");
    expect(page).not.toContain("Kudos you received");
    expect(count(page, "feed")).toBe(FEED_WINDOW.initial);
  });
});

describe("the home feed with kudos types and GIFs", () => {
  it("a recent kudos shows its type's card and, under it, the GIF the giver picked (allowlisted https only)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcd1234.supabase.co");
    try {
      const newest = [...ctx.store.kudos].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!;
      newest.typeId = "kudos-type-teamwork";
      newest.gif = { provider: "curated", id: "g1", url: "https://abcd1234.supabase.co/storage/v1/object/public/kudos-type-images/gifs/a.gif", previewUrl: null, alt: "Confetti falling" };
      const page = await home();
      expect(page).toContain('<img src="https://abcd1234.supabase.co/storage/v1/object/public/kudos-type-images/gifs/a.gif" alt="Confetti falling" loading="lazy" referrerPolicy="no-referrer"/>');
      newest.gif = { ...newest.gif, url: "https://evil.example.com/a.gif" };
      expect(await home()).not.toContain("evil.example.com");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the home page never shows dollars (money rules: only gift card redemptions do)", () => {
  it("a member's home: balance, lists and cards in points only", async () => {
    ctx.store.settings.pointsEnabled = true;
    ctx.store.settings.dollarsPerPoint = 0.1;
    expect(await home()).not.toMatch(/\$\s?\d/);
  });
});

describe("how to give kudos, at the top of the home page", () => {
  it("says what /kudos on its own does: points and prizes, or the form with points off", async () => {
    expect((await home()).replace(/<[^>]+>/g, "")).toContain("or type /kudos on its own to see your points and prizes. You can also pick Give kudos from any message");
    ctx.store.settings.pointsEnabled = false;
    expect((await home()).replace(/<[^>]+>/g, "")).toContain("or type /kudos on its own to open the form. You can also pick");
  });
});
