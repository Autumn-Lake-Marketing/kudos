import { afterEach, describe, expect, it, vi } from "vitest";
import type { CuratedGif } from "@/lib/domain/types";
import { curatedCandidates, pageOf } from "@/lib/gifs/curated";
import { absoluteGifUrl, isAllowedGifUrl, isAttachableGifUrl, PROVIDER_MEDIA_HOSTS } from "@/lib/gifs/hosts";
import { chosenService, GIF_SERVICE_STATUS_TEXT, gifCustomerId, gifServiceStatus, providerEnabled } from "@/lib/gifs/provider";
import { gifQuery, messageKeywords, typeWords } from "@/lib/gifs/query";
import { selectGifs } from "@/lib/gifs/select";
import type { FetchLike, GifCandidate, GifEnv } from "@/lib/gifs/types";

/**
 * The GIF layer (src/lib/gifs): curated GIFs first-class, a GIF service off by default. Every
 * test here mocks fetch: no request ever leaves the machine.
 */

const SUPABASE = "https://abcd1234.supabase.co";
const SITE = "https://kudos-staging.example.com";
const BASE_ENV: GifEnv = { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SITE_URL: SITE };
const STORAGE = `${SUPABASE}/storage/v1/object/public/kudos-type-images/gifs`;
const TEAMWORK = { title: "Teamwork", gifKeywords: "teamwork, high five" };

function curated(n: number): GifCandidate[] {
  return Array.from({ length: n }, (_, i) => ({ provider: "curated" as const, id: `g${i}`, url: `${STORAGE}/g${i}.gif`, previewUrl: null, alt: `GIF ${i}` }));
}

/** A fetch that records every call and answers with `answer`. */
function fakeFetch(answer: (url: string) => { ok?: boolean; status?: number; json?: unknown; throws?: Error } | "hang") {
  const calls: string[] = [];
  const impl: FetchLike = (url, init) => {
    calls.push(url);
    const a = answer(url);
    if (a === "hang") {
      return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" }))));
    }
    if (a.throws) return Promise.reject(a.throws);
    return Promise.resolve({
      ok: a.ok ?? true,
      status: a.status ?? 200,
      json: async () => {
        if (a.json === "BAD") throw new SyntaxError("Unexpected token");
        return a.json;
      },
    });
  };
  return { impl, calls };
}

const klipyItem = (id: number, host = "static.klipy.com") => ({
  id,
  slug: `slug-${id}`,
  title: `High five ${id}`,
  type: "gif",
  file: {
    hd: { gif: { url: `https://${host}/ii/abc/14/af/hd${id}.gif`, width: 498, height: 498, size: 4001918 } },
    md: { gif: { url: `https://${host}/ii/abc/14/af/md${id}.gif`, width: 220, height: 220, size: 300000 } },
    sm: { gif: { url: `https://${host}/ii/abc/14/af/sm${id}.gif`, width: 120, height: 120, size: 90000 } },
    xs: { gif: { url: `https://${host}/ii/abc/14/af/xs${id}.gif`, width: 90, height: 90, size: 71468 } },
  },
});
const klipyBody = (items: unknown[]) => ({ result: true, data: { data: items, current_page: 1, per_page: 8, has_next: true } });

afterEach(() => vi.restoreAllMocks());

describe("which GIF service is on", () => {
  it("off by default: unset, 'off' or anything else is no service, even with keys set", () => {
    for (const value of [undefined, "", "off", "OFF", "tenor", "klipy2"]) {
      const env = { KUDOS_GIF_PROVIDER: value, KLIPY_APP_KEY: "k", GIPHY_API_KEY: "g" };
      expect(chosenService(env), String(value)).toBeNull();
      expect(providerEnabled(env), String(value)).toBe(false);
      expect(gifServiceStatus(env)).toBe("off");
    }
  });

  it("on only with its key; chosen without a key is curated only, and Settings says so (never the key)", () => {
    expect(providerEnabled({ KUDOS_GIF_PROVIDER: "klipy", KLIPY_APP_KEY: "k" })).toBe(true);
    expect(providerEnabled({ KUDOS_GIF_PROVIDER: " Giphy ", GIPHY_API_KEY: "g" })).toBe(true);
    expect(providerEnabled({ KUDOS_GIF_PROVIDER: "klipy", GIPHY_API_KEY: "g" })).toBe(false);
    expect(providerEnabled({ KUDOS_GIF_PROVIDER: "klipy", KLIPY_APP_KEY: "  " })).toBe(false);
    expect(gifServiceStatus({ KUDOS_GIF_PROVIDER: "klipy" })).toBe("missing_key");
    expect(gifServiceStatus({ KUDOS_GIF_PROVIDER: "klipy", KLIPY_APP_KEY: "secret-key" })).toBe("connected");
    expect(GIF_SERVICE_STATUS_TEXT).toEqual({
      off: "Using your curated GIFs (GIF service off)",
      connected: "GIF service connected",
      missing_key: "GIF service on but no key set: using your curated GIFs",
    });
  });

  it("the customer id is an HMAC of the person id with KUDOS_GIF_ID_SECRET; no secret, none sent", () => {
    const a = gifCustomerId("person-1", { KUDOS_GIF_ID_SECRET: "s3cret" });
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toContain("person-1");
    expect(gifCustomerId("person-1", { KUDOS_GIF_ID_SECRET: "s3cret" })).toBe(a);
    expect(gifCustomerId("person-2", { KUDOS_GIF_ID_SECRET: "s3cret" })).not.toBe(a);
    expect(gifCustomerId("person-1", { KUDOS_GIF_ID_SECRET: "other" })).not.toBe(a);
    expect(gifCustomerId("person-1", {})).toBeNull();
    expect(gifCustomerId(null, { KUDOS_GIF_ID_SECRET: "s3cret" })).toBeNull();
  });
});

describe("the GIF host allowlist", () => {
  it("our Storage's GIF files, our site's /kudos-gifs/ art and the services' media hosts; https only", () => {
    expect(isAllowedGifUrl(`${STORAGE}/a.gif`, BASE_ENV)).toBe(true);
    expect(isAllowedGifUrl(`${SITE}/kudos-gifs/confetti.gif`, BASE_ENV)).toBe(true);
    expect(isAllowedGifUrl("https://static.klipy.com/ii/abc/one.gif", BASE_ENV)).toBe(true);
    expect(isAllowedGifUrl("https://media2.giphy.com/media/abc/giphy.gif", BASE_ENV)).toBe(true);
    expect(isAllowedGifUrl("https://i.giphy.com/abc.gif", BASE_ENV)).toBe(true);
    for (const bad of [
      `http://abcd1234.supabase.co/storage/v1/object/public/kudos-type-images/gifs/a.gif`,
      `${SUPABASE}/storage/v1/object/public/kudos-prize-images/a.gif`,
      `${SUPABASE}/storage/v1/object/public/kudos-type-images/types/a.png`,
      `${SUPABASE}/storage/v1/object/public/kudos-type-images/gifs/../../x.gif`,
      `${SITE}/api/cards/abc`,
      `${SITE}/admin`,
      "https://evil.example.com/a.gif",
      "https://static.klipy.com.evil.example.com/a.gif",
      "https://user:pass@static.klipy.com/a.gif",
      "https://static.klipy.com:8443/a.gif",
      "javascript:alert(1)",
      "data:image/gif;base64,R0lGOD",
      `https://static.klipy.com/${"a".repeat(1000)}.gif`,
      "https://static.klipy.com/a b.gif",
      "https://media.giphy.com/media/bad%/giphy.gif",
      "https://media.giphy.com/media/100%.gif",
      "not a url",
    ]) {
      expect(isAllowedGifUrl(bad, BASE_ENV), bad).toBe(false);
    }
    // Without a Supabase / site URL those hosts simply aren't allowed.
    expect(isAllowedGifUrl(`${STORAGE}/a.gif`, {})).toBe(false);
    expect(PROVIDER_MEDIA_HOSTS.klipy).toContain("static.klipy.com");
  });

  it("an admin attaches only a .gif on a GIF service's media host", () => {
    expect(isAttachableGifUrl("https://media.giphy.com/media/abc/giphy.gif")).toBe(true);
    expect(isAttachableGifUrl(" https://static.klipy.com/ii/a/b.GIF ")).toBe(true);
    expect(isAttachableGifUrl("https://media.giphy.com/media/abc/giphy.webp")).toBe(false);
    expect(isAttachableGifUrl("http://media.giphy.com/media/abc/giphy.gif")).toBe(false);
    expect(isAttachableGifUrl("https://example.com/x.gif")).toBe(false);
    expect(isAttachableGifUrl(`${STORAGE}/a.gif`)).toBe(false);
    // A path that doesn't decode is refused here too, so it's never saved (review r1).
    expect(isAttachableGifUrl("https://media.giphy.com/media/bad%/giphy.gif")).toBe(false);
  });

  it("site paths become absolute with the site URL, and nothing without one", () => {
    expect(absoluteGifUrl("/kudos-gifs/confetti.gif", BASE_ENV)).toBe(`${SITE}/kudos-gifs/confetti.gif`);
    expect(absoluteGifUrl("/kudos-gifs/confetti.gif", { NEXT_PUBLIC_SITE_URL: `${SITE}/` })).toBe(`${SITE}/kudos-gifs/confetti.gif`);
    expect(absoluteGifUrl("/kudos-gifs/confetti.gif", {})).toBeNull();
    expect(absoluteGifUrl(`${STORAGE}/a.gif`, {})).toBe(`${STORAGE}/a.gif`);
    expect(absoluteGifUrl(null, BASE_ENV)).toBeNull();
  });
});

describe("curated GIFs", () => {
  const row = (i: number, extra: Partial<CuratedGif> = {}): CuratedGif => ({ id: `g${i}`, typeId: "t", imagePath: `gifs/g${i}.gif`, imageUrl: null, alt: `GIF ${i}`, isActive: true, sortOrder: i, ...extra });
  const urlOf = (g: CuratedGif) => (g.imageUrl ? g.imageUrl : `${STORAGE}/${g.imagePath!.slice(5)}`);

  it("active ones in the admins' order, with absolute allowlisted URLs; alt falls back to 'GIF'", () => {
    const gifs = [row(2), row(0, { isActive: false }), row(1, { alt: "  " }), row(3, { imagePath: null, imageUrl: "/kudos-gifs/confetti.gif" }), row(4, { imagePath: null, imageUrl: "https://evil.example.com/x.gif" })];
    expect(curatedCandidates(gifs, urlOf, BASE_ENV)).toEqual([
      { provider: "curated", id: "g1", url: `${STORAGE}/g1.gif`, previewUrl: null, alt: "GIF" },
      { provider: "curated", id: "g2", url: `${STORAGE}/g2.gif`, previewUrl: null, alt: "GIF 2" },
      { provider: "curated", id: "g3", url: `${SITE}/kudos-gifs/confetti.gif`, previewUrl: null, alt: "GIF 3" },
    ]);
    // One bad link (a stray "%") is skipped; the type's other GIFs still show (review r1).
    expect(curatedCandidates([row(5, { imagePath: null, imageUrl: "https://media.giphy.com/media/100%.gif" }), row(1)], urlOf, BASE_ENV).map((c) => c.id)).toEqual(["g1"]);
    // No site URL: our placeholder art can't be loaded by Slack, so it's left out.
    expect(curatedCandidates([row(3, { imagePath: null, imageUrl: "/kudos-gifs/confetti.gif" })], urlOf, { NEXT_PUBLIC_SUPABASE_URL: SUPABASE })).toEqual([]);
  });

  it("pages of three; Shuffle moves through the set and wraps around; three or fewer: no Shuffle", () => {
    const five = ["a", "b", "c", "d", "e"];
    expect(pageOf(five, 0)).toEqual({ items: ["a", "b", "c"], offset: 0, nextOffset: 3, canShuffle: true });
    expect(pageOf(five, 3)).toEqual({ items: ["d", "e", "a"], offset: 3, nextOffset: 1, canShuffle: true });
    expect(pageOf(five, 1)).toEqual({ items: ["b", "c", "d"], offset: 1, nextOffset: 4, canShuffle: true });
    expect(pageOf(five, 12)).toMatchObject({ items: ["c", "d", "e"], offset: 2 });
    expect(pageOf(five, -1)).toMatchObject({ items: ["e", "a", "b"], offset: 4 });
    expect(pageOf(["a", "b", "c"], 2)).toEqual({ items: ["a", "b", "c"], offset: 0, nextOffset: 0, canShuffle: false });
    expect(pageOf(["a"], 0)).toEqual({ items: ["a"], offset: 0, nextOffset: 0, canShuffle: false });
    expect(pageOf([], 4)).toEqual({ items: [], offset: 0, nextOffset: 0, canShuffle: false });
  });
});

describe("the search words", () => {
  it("type words: its GIF words, else its title", () => {
    expect(typeWords(TEAMWORK)).toBe("teamwork high five");
    expect(typeWords({ title: "Big win", gifKeywords: "" })).toBe("big win");
  });

  it("up to four significant words from the message: no mentions, channels, links, emails, digits, short or common words", () => {
    const message = "<@U123ABC> Thanks for jumping into the <#C1|launch> release on 12/3! See https://example.com/x and mail me at a@b.com. Brilliant debugging, brilliant teamwork &amp; patience 2024";
    expect(messageKeywords(message)).toEqual(["jumping", "release", "mail", "brilliant"]);
    expect(messageKeywords("ok so it is")).toEqual([]);
  });

  it("the query: type words then the message's; 'Match my message' off = type words only; never the whole message; at most 100", () => {
    const message = "You rescued the quarterly migration with calm debugging!";
    expect(gifQuery({ type: TEAMWORK, message, matchMessage: true })).toBe("teamwork high five rescued quarterly migration calm");
    expect(gifQuery({ type: TEAMWORK, message, matchMessage: false })).toBe("teamwork high five");
    // A word already in the type's words isn't repeated.
    expect(gifQuery({ type: TEAMWORK, message: "Great teamwork on launch", matchMessage: true })).toBe("teamwork high five launch");
    expect(gifQuery({ type: { title: "x", gifKeywords: "w ".repeat(80) }, message: "", matchMessage: true }).length).toBeLessThanOrEqual(100);
    // A search the giver typed wins (provider mode): its words only.
    expect(gifQuery({ type: TEAMWORK, message, matchMessage: true, search: "  Happy <@U1> dance 2!! https://x.io " })).toBe("happy dance");
  });
});

describe("selectGifs(): service → curated → none, never throws", () => {
  const KLIPY_ENV: GifEnv = { ...BASE_ENV, KUDOS_GIF_PROVIDER: "klipy", KLIPY_APP_KEY: "test-app-key", KUDOS_GIF_ID_SECRET: "s3cret" };

  it("off by default: curated only and no HTTP at all, even with keys set", async () => {
    const { impl, calls } = fakeFetch(() => ({ json: klipyBody([klipyItem(1)]) }));
    const env = { ...BASE_ENV, KUDOS_GIF_PROVIDER: "off", KLIPY_APP_KEY: "k", GIPHY_API_KEY: "g" };
    const result = await selectGifs({ type: TEAMWORK, curated: curated(5), message: "Thanks!", matchMessage: true, env, fetchImpl: impl });
    expect(result).toEqual({ source: "curated", candidates: curated(5).slice(0, 3), offset: 0, nextOffset: 3, service: null });
    expect(calls).toEqual([]);
    // Unset is the same; so is a chosen service without its key.
    expect((await selectGifs({ type: TEAMWORK, curated: curated(2), message: "", matchMessage: true, env: BASE_ENV, fetchImpl: impl })).source).toBe("curated");
    expect((await selectGifs({ type: TEAMWORK, curated: curated(2), message: "", matchMessage: true, env: { ...BASE_ENV, KUDOS_GIF_PROVIDER: "klipy" }, fetchImpl: impl })).source).toBe("curated");
    expect(calls).toEqual([]);
  });

  it("curated: Shuffle's offset pages through the type's set and wraps; no type or no GIFs: none", async () => {
    const five = curated(5);
    const page2 = await selectGifs({ type: TEAMWORK, curated: five, message: "", matchMessage: true, offset: 3, env: BASE_ENV });
    expect(page2.candidates.map((c) => c.id)).toEqual(["g3", "g4", "g0"]);
    expect(page2.nextOffset).toBe(1);
    expect((await selectGifs({ type: TEAMWORK, curated: curated(3), message: "", matchMessage: true, env: BASE_ENV })).nextOffset).toBeNull();
    expect(await selectGifs({ type: null, curated: five, message: "", matchMessage: true, env: BASE_ENV })).toMatchObject({ source: "none", candidates: [] });
    expect(await selectGifs({ type: TEAMWORK, curated: [], message: "", matchMessage: true, env: BASE_ENV })).toMatchObject({ source: "none", candidates: [], nextOffset: null });
  });

  it("KLIPY on and keyed: keywords only, a hashed customer id, content_filter=high, gif only; URLs used as given, in KLIPY's order; one batch of 9 serves three Shuffles", async () => {
    const { impl, calls } = fakeFetch(() => ({ json: klipyBody([1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => klipyItem(i))) }));
    const message = "<@U999> You rescued the quarterly migration with calm debugging! Call me at 555-1234.";
    const result = await selectGifs({ type: TEAMWORK, curated: curated(5), message, matchMessage: true, personId: "person-1", offset: 2, env: KLIPY_ENV, fetchImpl: impl });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!);
    expect(`${url.origin}${url.pathname}`).toBe("https://api.klipy.com/api/v1/test-app-key/gifs/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "teamwork high five rescued quarterly migration calm",
      per_page: "9",
      page: "1",
      content_filter: "high",
      format_filter: "gif",
      customer_id: gifCustomerId("person-1", KLIPY_ENV),
    });
    // Never the whole message, a Slack id or a person id.
    expect(calls[0]).not.toMatch(/U999|person-1|555|debugging%21|Call/);
    expect(result).toEqual({
      source: "provider",
      service: "klipy",
      offset: 2,
      nextOffset: 3,
      // The third Shuffle of the first batch: results 7–9.
      candidates: [7, 8, 9].map((id) => ({
        provider: "klipy",
        id: String(id),
        url: `https://static.klipy.com/ii/abc/14/af/md${id}.gif`,
        previewUrl: `https://static.klipy.com/ii/abc/14/af/sm${id}.gif`,
        alt: `High five ${id}`,
      })),
    });
  });

  it("no KUDOS_GIF_ID_SECRET: no customer id is sent", async () => {
    const { impl, calls } = fakeFetch(() => ({ json: klipyBody([klipyItem(1)]) }));
    await selectGifs({ type: TEAMWORK, curated: [], message: "", matchMessage: false, personId: "person-1", env: { ...KLIPY_ENV, KUDOS_GIF_ID_SECRET: "" }, fetchImpl: impl });
    expect(new URL(calls[0]!).searchParams.has("customer_id")).toBe(false);
  });

  it("falls back to the curated GIFs on an empty answer, a 429, a 500, bad JSON, a network error, a timeout or hosts off the allowlist", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const answers: Parameters<typeof fakeFetch>[0][] = [
      () => ({ json: klipyBody([]) }),
      () => ({ ok: false, status: 429, json: { error: "rate limited" } }),
      () => ({ ok: false, status: 500, json: {} }),
      () => ({ json: "BAD" }),
      () => ({ json: { result: false } }),
      () => ({ throws: new TypeError("fetch failed") }),
      () => "hang",
      () => ({ json: klipyBody([klipyItem(1, "evil.example.com"), klipyItem(2, "static.klipy.com.evil.example.com")]) }),
    ];
    for (const answer of answers) {
      const { impl, calls } = fakeFetch(answer);
      const result = await selectGifs({ type: TEAMWORK, curated: curated(4), message: "Thanks!", matchMessage: true, offset: 1, env: KLIPY_ENV, fetchImpl: impl, timeoutMs: 20 });
      expect(calls).toHaveLength(1);
      // From the curated set's start (a service page number isn't a curated offset).
      expect(result).toEqual({ source: "curated", candidates: curated(4).slice(0, 3), offset: 0, nextOffset: 3, service: null });
    }
    // No curated GIFs either: no GIF section, still no error.
    const { impl } = fakeFetch(() => ({ ok: false, status: 429 }));
    expect(await selectGifs({ type: TEAMWORK, curated: [], message: "", matchMessage: true, env: KLIPY_ENV, fetchImpl: impl })).toMatchObject({ source: "none" });
    // Logs only the service and the error's name: never the key, the URL or the words.
    for (const call of (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls) expect(JSON.stringify(call)).not.toMatch(/test-app-key|Thanks|teamwork/);
  });

  it("Shuffle on GIFs that came from the type's own set stays there (never the service), walking it", async () => {
    const { impl, calls } = fakeFetch(() => ({ json: klipyBody([klipyItem(1)]) }));
    const result = await selectGifs({ type: TEAMWORK, curated: curated(5), message: "", matchMessage: true, offset: 3, curatedOnly: true, env: KLIPY_ENV, fetchImpl: impl });
    expect(calls).toEqual([]);
    expect(result).toMatchObject({ source: "curated", offset: 3, nextOffset: 1 });
    expect(result.candidates.map((c) => c.id)).toEqual(["g3", "g4", "g0"]);
  });

  it("a GIF whose preview is off the allowlist is left out", async () => {
    const item = klipyItem(1);
    item.file.sm.gif.url = "https://evil.example.com/sm.gif";
    const { impl } = fakeFetch(() => ({ json: klipyBody([item, klipyItem(2)]) }));
    const result = await selectGifs({ type: TEAMWORK, curated: [], message: "", matchMessage: false, env: KLIPY_ENV, fetchImpl: impl });
    expect(result.candidates.map((c) => c.id)).toEqual(["2"]);
  });

  it("GIPHY (optional): rating=g, its key as api_key, limit and offset by page", async () => {
    const { impl, calls } = fakeFetch(() => ({
      json: { data: [{ id: "abc", title: "Yay", images: { fixed_height: { url: "https://media1.giphy.com/media/abc/200.gif" }, fixed_height_small: { url: "https://media1.giphy.com/media/abc/100.gif" } } }] },
    }));
    const env = { ...BASE_ENV, KUDOS_GIF_PROVIDER: "giphy", GIPHY_API_KEY: "giphy-key" };
    const result = await selectGifs({ type: TEAMWORK, curated: [], message: "", matchMessage: false, offset: 3, env, fetchImpl: impl });
    const url = new URL(calls[0]!);
    expect(`${url.origin}${url.pathname}`).toBe("https://api.giphy.com/v1/gifs/search");
    // Shuffle 3 starts the second batch of 9.
    expect(Object.fromEntries(url.searchParams)).toEqual({ api_key: "giphy-key", q: "teamwork high five", limit: "9", offset: "9", rating: "g", lang: "en" });
    expect(result).toMatchObject({ source: "provider", service: "giphy", candidates: [{ provider: "giphy", id: "abc", url: "https://media1.giphy.com/media/abc/200.gif", previewUrl: "https://media1.giphy.com/media/abc/100.gif", alt: "Yay" }] });
  });
});
