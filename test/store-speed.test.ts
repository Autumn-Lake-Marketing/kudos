/**
 * The store's pages read as little as they can (Avi, Dec 21, 2026: /rewards/premium-gifts crashed on a
 * statement timeout and the site felt slow): the reward list once per page, everything that doesn't
 * depend on something else at the same time, no link prefetches (each ran the whole sign-in check and
 * a prize read: 179 of them for one look at Gift cards), and a page that says Try again when a read
 * fails instead of the crash page.
 */
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/authorize";
import { MemoryStore, PLACEHOLDER_OWNER_EMAILS } from "@/lib/data/memory-store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { renderHtml } from "./render";
import { storePageHtml } from "./store-pages";

const ctx = vi.hoisted(() => ({ user: null as SessionUser | null, store: null as unknown as MemoryStore, links: [] as { href: string; prefetch?: boolean }[], refresh: 0, pending: false }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => ctx.user, getSessionState: async () => (ctx.user ? { kind: "ok", user: ctx.user } : { kind: "signed_out" }) }));
vi.mock("@/lib/data", () => ({ getUserStore: async () => ctx.store, getOwnerReader: () => ctx.store, getPointsWriter: async () => ctx.store }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/rewards/gift-cards",
  useRouter: () => ({ refresh: () => void (ctx.refresh += 1) }),
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/link", async () => {
  const react = await import("react");
  return {
    useLinkStatus: () => ({ pending: ctx.pending }),
    default: ({ href, prefetch, children, scroll: _scroll, replace: _replace, ...rest }: { href: string; prefetch?: boolean; scroll?: boolean; replace?: boolean; children: React.ReactNode }) => {
      ctx.links.push({ href, prefetch });
      return react.createElement("a", { href, ...rest }, children);
    },
  };
});

const { default: RewardsPage } = await import("@/app/rewards/page");
const { default: FeaturedPage } = await import("@/app/rewards/featured/page");
const { default: PrizePage } = await import("@/app/rewards/[id]/page");
const { default: HomePage } = await import("@/app/page");
const { default: StoreErrorPage } = await import("@/app/rewards/error");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** How many times each read ran, and how many were waiting for an answer at once. */
function watch(store: MemoryStore, names: readonly (keyof MemoryStore & string)[]) {
  const calls: Record<string, number> = {};
  const seen = { open: 0, most: 0 };
  for (const name of names) {
    const real = (store[name] as (...a: unknown[]) => Promise<unknown>).bind(store);
    calls[name] = 0;
    (store as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      calls[name]! += 1;
      seen.open += 1;
      seen.most = Math.max(seen.most, seen.open);
      await new Promise((r) => setTimeout(r, 5));
      seen.open -= 1;
      return real(...args);
    };
  }
  return { calls, seen };
}

beforeEach(() => {
  ctx.store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  ctx.user = { id: "u-maya", email: "maya.cohen@example.com", emailVerified: true, signInMethod: "slack" };
  ctx.links = [];
  ctx.refresh = 0;
});

describe("what a store page reads", () => {
  const PAGES: Record<string, () => Promise<string>> = {
    "/rewards": () => renderHtml(RewardsPage({ searchParams: Promise.resolve({}) })),
    "/rewards/all": () => storePageHtml(),
    "/rewards/gift-cards": () => storePageHtml({ category: "gift_cards" }),
    "/rewards/premium-gifts": () => storePageHtml({ category: "premium_gifts" }),
    "/rewards/featured": () => renderHtml(FeaturedPage()),
  };
  for (const [route, render] of Object.entries(PAGES)) {
    it(`${route}: the reward list, the balance and the settings once each, at the same time`, async () => {
      const { calls, seen } = watch(ctx.store, ["listPrizes", "listLedger", "getPointsConfig"]);
      expect(await render()).toContain("Your balance");
      expect(calls).toEqual({ listPrizes: 1, listLedger: 1, getPointsConfig: 1 });
      expect(seen.most).toBeGreaterThanOrEqual(2);
    });
  }

  for (const [route, render] of Object.entries(PAGES)) {
    it(`${route}: starts photo signing while the balance is still pending`, async () => {
      const gate = Promise.withResolvers<void>();
      const ledger = ctx.store.listLedger.bind(ctx.store);
      vi.spyOn(ctx.store, "listLedger").mockImplementation(async (query) => {
        await gate.promise;
        return ledger(query);
      });
      const sign = vi.spyOn(ctx.store, "prizeImageUrls");
      const page = render();
      try {
        await vi.waitFor(() => expect(sign).toHaveBeenCalledTimes(1));
      } finally {
        gate.resolve();
        await page;
      }
    });
  }

  it("a reward's page reads just that reward", async () => {
    const prize = (await ctx.store.listPrizes())[0]!;
    const { calls } = watch(ctx.store, ["listPrizes", "getPrize", "listLedger"]);
    await renderHtml(PrizePage({ params: Promise.resolve({ id: prize.id }), searchParams: Promise.resolve({}) }));
    expect(calls).toEqual({ listPrizes: 0, getPrize: 1, listLedger: 1 });
  });

  it("the home page reads the points settings once", async () => {
    const { calls } = watch(ctx.store, ["getPointsConfig"]);
    expect(await renderHtml(HomePage())).toContain("Hi Maya");
    expect(calls).toEqual({ getPointsConfig: 1 });
  });
});

describe("no prefetch storms", () => {
  it("reward cards, category links and the sidebar don't prefetch", async () => {
    await storePageHtml({ category: "gift_cards" });
    await storePageHtml();
    await renderHtml(RewardsPage({ searchParams: Promise.resolve({}) }));
    const cards = ctx.links.filter((l) => /^\/rewards\/(?!all|featured|history|gift-cards|premium-gifts|apparel|experiences|give-back)/.test(l.href));
    expect(cards.length).toBeGreaterThan(5);
    expect(cards.filter((l) => l.prefetch !== false)).toEqual([]);
    expect(ctx.links.filter((l) => l.href === "/feedback").every((l) => l.prefetch === false)).toBe(true);
    // Nothing on these pages does: the logo, the breadcrumb and the buttons included.
    expect(ctx.links.filter((l) => l.prefetch !== false).map((l) => l.href)).toEqual([]);
  });
});

describe("a read that fails", () => {
  it("throws to the store's own error page (never the crash page), which every store path has", async () => {
    ctx.store.listPrizes = async () => {
      throw new Error("list prizes: canceling statement due to statement timeout");
    };
    await expect(storePageHtml({ category: "premium_gifts" })).rejects.toThrow(/statement timeout/);
    for (const dir of ["rewards", "prizes", "redemptions"]) expect(readFileSync(path.resolve(import.meta.dirname, "..", "src", "app", dir, "error.tsx"), "utf8"), dir).toContain("RewardsError");
  });

  it("says so in plain words, without the error, and Try again asks for the page again", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const reset = vi.fn();
    const root = createRoot(host);
    await act(async () => root.render(createElement(StoreErrorPage, { error: new Error("list prizes: canceling statement due to statement timeout"), reset })));
    expect(host.textContent).toContain("We couldn't load rewards");
    expect(host.textContent).toContain("Your points and requests are safe");
    expect(host.textContent).not.toMatch(/statement|timeout|list prizes/);
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
    expect(ctx.refresh).toBe(1);
    expect(reset).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });
});

describe("Avi's store walkthrough", () => {
  it("loads just one category, starting the first row before the rest", async () => {
    const read = vi.spyOn(ctx.store, "listPrizes");
    await storePageHtml({ category: "premium_gifts" });
    expect(read).toHaveBeenCalledExactlyOnceWith({ category: "premium_gifts" });
    const all = await storePageHtml();
    const grid = new DOMParser().parseFromString(all, "text/html");
    const cards = [...grid.querySelectorAll(".store-card")];
    expect(cards.length).toBeGreaterThan(4);
    expect(grid.querySelector(".store-card img[loading=eager]")).not.toBeNull();
    for (const [index, card] of cards.entries()) {
      const photo = card.querySelector("img");
      if (photo) expect(photo.getAttribute("loading")).toBe(index < 4 ? "eager" : "lazy");
    }
  });

  it("reuses a loaded private picture only with a fresh authorization for that object and retries a failed URL", async () => {
    const { StorePhoto } = await import("@/components/shop/StorePhoto");
    const host = document.createElement("div");
    const root = createRoot(host);
    async function render(photoId: string, src: string) {
      await act(async () => root.render(createElement(StorePhoto, { photoId, src, alt: "Test", key: src })));
      return host.querySelector("img")!;
    }
    const first = await render("one", "/private/a?v=1");
    await act(async () => first.dispatchEvent(new Event("load")));
    const second = await render("one", "/private/a?v=2");
    expect(second.getAttribute("src")).toBe("/private/a?v=1");
    await act(async () => second.dispatchEvent(new Event("error")));
    expect(second.getAttribute("src")).toBe("/private/a?v=2");
    await act(async () => second.dispatchEvent(new Event("load")));
    expect((await render("one", "/private/b?v=3")).getAttribute("src")).toBe("/private/b?v=3");
    expect((await render("two", "/private/a?v=4")).getAttribute("src")).toBe("/private/a?v=4");
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 60 * 1000);
    try {
      expect((await render("one", "/private/a?v=5")).getAttribute("src")).toBe("/private/a?v=5");
    } finally {
      clock.mockRestore();
    }
    await act(async () => root.unmount());
  });

  it("reuses an in-place card until the original deadline and never treats an old load as the new URL", async () => {
    const { StorePhoto } = await import("@/components/shop/StorePhoto");
    const host = document.createElement("div");
    const root = createRoot(host);
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const show = async (v: number) => {
      await act(async () => root.render(createElement(StorePhoto, { photoId: "same-card", src: `/cover?v=${v}`, alt: "" })));
      return host.querySelector("img")!;
    };
    try {
      const first = await show(1);
      await act(async () => first.dispatchEvent(new Event("load")));
      clock.mockReturnValue(start + 25 * 60_000);
      expect(await show(2)).toBe(first);
      clock.mockReturnValue(start + 31 * 60_000);
      const next = await show(3);
      expect(next).toBe(first);
      expect(next.getAttribute("src")).toBe("/cover?v=3");
      // No load event for v3. A new authorization must be used as-is.
      expect((await show(4)).getAttribute("src")).toBe("/cover?v=4");
    } finally {
      clock.mockRestore();
      await act(async () => root.unmount());
    }
  });

  it("keeps server markup and hydration aligned even with a warm document cache", async () => {
    const { StorePhoto } = await import("@/components/shop/StorePhoto");
    const host = document.createElement("div");
    const photo = (v: number) => createElement(StorePhoto, { photoId: "warm", src: `/warm?v=${v}`, alt: "" });
    const previous = createRoot(host);
    await act(async () => previous.render(photo(1)));
    await act(async () => host.querySelector("img")!.dispatchEvent(new Event("load")));
    await act(async () => previous.unmount());
    host.innerHTML = renderToString(photo(2));
    expect(host.querySelector("img")?.getAttribute("src")).toBe("/warm?v=2");
    const warnings = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => { root = hydrateRoot(host, photo(2)); });
      expect(warnings).not.toHaveBeenCalled();
      expect(host.querySelector("img")?.getAttribute("src")).toBe("/warm?v=1");
    } finally {
      warnings.mockRestore();
      await act(async () => root?.unmount());
    }
  });

  it("remembers a private picture already loaded before hydration without another load event", async () => {
    const { StorePhoto } = await import("@/components/shop/StorePhoto");
    const rootHost = document.createElement("div");
    const root = createRoot(rootHost);
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(200);
    try {
      for (const version of [1, 2]) {
        await act(async () => root.render(createElement(StorePhoto, {
          key: version, photoId: "hydrated", src: `/private/ready?v=${version}`, alt: "",
        })));
      }
      expect(rootHost.querySelector("img")?.getAttribute("src")).toBe("/private/ready?v=1");
    } finally {
      complete.mockRestore();
      width.mockRestore();
      await act(async () => root.unmount());
    }
  });

  it("delays announcements and keeps the live region until the last pending navigation finishes", async () => {
    const { LinkProgress } = await import("@/components/LinkProgress");
    const host = document.body.appendChild(document.createElement("div"));
    const status = document.body.appendChild(document.createElement("span"));
    status.id = "navigation-status";
    const root = createRoot(host);
    vi.useFakeTimers();
    ctx.pending = true;
    try {
      const links = [1, 2].map((key) => createElement(LinkProgress, { key }));
      await act(async () => root.render(links));
      expect(host.querySelectorAll(".link-pending")).toHaveLength(2);
      expect(status.textContent).toBe("");
      await act(async () => { vi.advanceTimersByTime(150); });
      expect(status.textContent).toBe("Loading…");
      await act(async () => root.render(links.slice(1)));
      expect(status.textContent).toBe("Loading…");
      ctx.pending = false;
      await act(async () => root.render(createElement(LinkProgress, { key: 2 })));
      expect(status.textContent).toBe("");
    } finally {
      ctx.pending = false;
      vi.useRealTimers();
      await act(async () => root.unmount());
      host.remove();
      status.remove();
    }
  });

  it("starts sidebar reads even on pages that do not show a points balance", async () => {
    ctx.user = { ...ctx.user!, email: PLACEHOLDER_OWNER_EMAILS[0]! };
    const { getShopContext } = await import("@/lib/shop/context");
    const gate = Promise.withResolvers<void>();
    const config = await ctx.store.getPointsConfig();
    vi.spyOn(ctx.store, "getPointsConfig").mockImplementationOnce(async () => {
      await gate.promise;
      return config;
    });
    const states = vi.spyOn(ctx.store, "listRequestStates");
    const context = getShopContext("/rewards/history");
    try {
      await vi.waitFor(() => expect(states).toHaveBeenCalledOnce());
    } finally {
      gate.resolve();
      await context;
    }
    expect((await context).sidebar.access).toBe("owner");
  });

  it("starts authorized sidebar counts while the catalogue is pending, without reading full requests", async () => {
    ctx.user = { ...ctx.user!, email: PLACEHOLDER_OWNER_EMAILS[0]! };
    const gate = Promise.withResolvers<void>();
    vi.spyOn(ctx.store, "listPrizes").mockImplementation(async () => {
      await gate.promise;
      return [];
    });
    const states = vi.spyOn(ctx.store, "listRequestStates");
    const drafts = vi.spyOn(ctx.store, "pendingCoachDraftCount");
    const requests = vi.spyOn(ctx.store, "listRedemptions");
    const page = renderHtml(RewardsPage({ searchParams: Promise.resolve({}) }));
    try {
      await vi.waitFor(() => {
        expect(states).toHaveBeenCalledOnce();
        expect(drafts).toHaveBeenCalledOnce();
      });
    } finally {
      gate.resolve();
      await page;
    }
    expect(states).toHaveBeenCalledOnce();
    expect(requests).not.toHaveBeenCalled();
  });

  it("does not start sidebar counts for regular staff", async () => {
    const states = vi.spyOn(ctx.store, "listRequestStates");
    const drafts = vi.spyOn(ctx.store, "pendingCoachDraftCount");
    await renderHtml(HomePage());
    expect(states).not.toHaveBeenCalled();
    expect(drafts).not.toHaveBeenCalled();
  });

  it("does not wait for the team feed to start loading the next page of personal kudos", async () => {
    const original = ctx.store.listKudos.bind(ctx.store);
    let release!: () => void;
    const team = new Promise<void>((resolve) => { release = resolve; });
    const read = vi.spyOn(ctx.store, "listKudos").mockImplementation(async (query) => {
      if (!query?.givenBy && !query?.receivedBy) await team;
      return original(query);
    });
    const pending = HomePage({ searchParams: Promise.resolve({ given: "10" }) });
    try {
      await vi.waitFor(() => expect(read.mock.calls.some(([q]) => q?.givenBy)).toBe(true));
    } finally {
      release();
      await pending;
    }
  });
});
