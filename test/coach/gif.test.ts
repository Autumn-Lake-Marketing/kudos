import { describe, expect, it, vi } from "vitest";
import { checkGifUrl, gifAltText, gifUrlProblem, MAX_GIF_URL } from "@/lib/coach/gif";
import { readMigrations } from "../db/migrations";

// A Coach announcement's optional gif_url: https, a GIF service's media host, ≤ 2,048 characters,
// answered as image/gif or image/webp. Fetch is always mocked here.

const OK = "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif";
const answer = (status: number, type: string | null) => vi.fn(async () => new Response(null, { status, headers: type ? { "content-type": type } : {} }));

describe("gif_url rules (no network)", () => {
  it("the allowed hosts, https only", () => {
    for (const url of [
      OK,
      "https://media0.giphy.com/media/x/giphy.gif",
      "https://media4.giphy.com/media/x/giphy.webp",
      "https://i.giphy.com/x.gif",
      "https://media.tenor.com/abc/x.gif",
      "https://media1.tenor.com/m/abc/x.gif",
      "https://static.klipy.com/ii/abc/x.gif",
    ]) {
      expect(gifUrlProblem(url), url).toBeNull();
    }
    for (const url of [
      "http://media.giphy.com/media/x/giphy.gif",
      "https://giphy.com/gifs/x",
      "https://media.giphy.com.evil.example.com/x.gif",
      "https://evil.example.com/media.giphy.com/x.gif",
      "https://user:pw@media.giphy.com/x.gif",
      "https://media.giphy.com:8443/x.gif",
      "https://tenor.com/view/x",
      "https://static1.klipy.com/x.gif",
      "https://kudos.example.com/kudos-gifs/confetti.gif",
      "javascript:alert(1)",
      "data:image/gif;base64,R0lGOD",
      "https://media.giphy.com/x .gif",
      "",
      `https://media.giphy.com/${"a".repeat(MAX_GIF_URL)}`,
    ]) {
      expect(gifUrlProblem(url), url).toMatch(/media\.giphy\.com, i\.giphy\.com, media\.tenor\.com or static\.klipy\.com/);
    }
  });

  it("the migration's check names the same hosts and length", () => {
    const sql = readMigrations().find((m) => m.file === "20261218000100_kudos_coach_connector.sql")!.sql;
    expect(sql).toContain("char_length(gif_url) <= 2048");
    expect(sql).toContain("gif_url ~ '^https://(media[0-9]*\\.giphy\\.com|i\\.giphy\\.com|media[0-9]*\\.tenor\\.com|static\\.klipy\\.com)/[^\\s]*$'");
  });
});

describe("checkGifUrl (mocked fetch)", () => {
  it("a HEAD request, no redirects followed; image/gif and image/webp pass", async () => {
    const gif = answer(200, "image/gif");
    expect(await checkGifUrl(OK, gif)).toEqual({ ok: true, url: OK });
    expect(gif).toHaveBeenCalledTimes(1);
    const [url, init] = gif.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(OK);
    expect(init).toMatchObject({ method: "HEAD", redirect: "manual" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(await checkGifUrl(OK, answer(200, "image/webp; charset=binary"))).toEqual({ ok: true, url: OK });
  });

  it("refused: another content type, an error, a redirect, a network failure; a bad URL never fetches", async () => {
    expect(await checkGifUrl(OK, answer(200, "text/html"))).toEqual({ ok: false, error: "The GIF link isn't a GIF or WebP image" });
    expect(await checkGifUrl(OK, answer(200, null))).toEqual({ ok: false, error: "The GIF link isn't a GIF or WebP image" });
    expect(await checkGifUrl(OK, answer(200, "image/png"))).toMatchObject({ ok: false });
    expect(await checkGifUrl(OK, answer(404, "image/gif"))).toEqual({ ok: false, error: "The GIF link didn't load (HTTP 404)" });
    expect(await checkGifUrl(OK, answer(302, "image/gif"))).toEqual({ ok: false, error: "The GIF link didn't load (HTTP 302)" });
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await checkGifUrl(OK, down)).toEqual({ ok: false, error: "Couldn't load the GIF to check it. Try again, or leave it out" });
    const never = vi.fn();
    expect(await checkGifUrl("https://evil.example.com/x.gif", never as unknown as typeof fetch)).toMatchObject({ ok: false });
    expect(never).not.toHaveBeenCalled();
  });

  it("alt text: the draft's title, else GIF", () => {
    expect(gifAltText({ title: "Happy holidays!" })).toBe("Happy holidays!");
    expect(gifAltText({ title: null })).toBe("GIF");
    expect(gifAltText({ title: "  " })).toBe("GIF");
  });
});
