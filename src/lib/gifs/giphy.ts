/**
 * GIPHY search (optional, off by default: KUDOS_GIF_PROVIDER=giphy and GIPHY_API_KEY turn it on).
 * GET https://api.giphy.com/v1/gifs/search with rating=g. GIPHY's terms ask for client-side calls
 * and "Powered By GIPHY"; get GIPHY's OK before turning this on. URLs are used exactly as given.
 */
import type { FetchLike, GifCandidate, GifProvider, GifSearch } from "./types";

export const GIPHY_API = "https://api.giphy.com/v1/gifs/search";

type GiphyItem = { id?: unknown; title?: unknown; images?: Record<string, { url?: unknown } | undefined> };
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function toCandidate(item: GiphyItem): GifCandidate | null {
  const images = item.images ?? {};
  const pick = (...names: string[]) => names.map((n) => str(images[n]?.url)).find((u) => u !== null) ?? null;
  const url = pick("fixed_height", "downsized", "original");
  if (!url) return null;
  return { provider: "giphy", id: str(item.id)?.slice(0, 200) ?? null, url, previewUrl: pick("fixed_height_small", "fixed_width_small"), alt: str(item.title)?.slice(0, 200) ?? "GIF" };
}

export class GiphyProvider implements GifProvider {
  readonly name = "giphy" as const;

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  async search(input: GifSearch): Promise<GifCandidate[]> {
    const limit = Math.max(1, input.limit);
    const params = new URLSearchParams({ api_key: this.apiKey, q: input.query, limit: String(limit), offset: String(Math.max(0, input.page) * limit), rating: "g", lang: "en" });
    const res = await this.fetchImpl(`${GIPHY_API}?${params}`, { signal: input.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`GIPHY answered ${res.status}`);
    const body = (await res.json()) as { data?: unknown };
    if (!Array.isArray(body?.data)) throw new Error("GIPHY answered without results");
    return body.data.flatMap((item) => {
      const c = item && typeof item === "object" ? toCandidate(item as GiphyItem) : null;
      return c ? [c] : [];
    });
  }
}
