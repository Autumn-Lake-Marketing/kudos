/**
 * KLIPY GIF search (implemented, off by default: KUDOS_GIF_PROVIDER=klipy and KLIPY_APP_KEY turn
 * it on). GET https://api.klipy.com/api/v1/{app_key}/gifs/search with q, per_page (8 to 50),
 * page (from 1), customer_id (a hash, optional), content_filter=high and format_filter=gif. The
 * app key is in the path, so this URL is never logged. Returned media URLs are used exactly as
 * given (never altered or re-hosted); results keep KLIPY's order.
 */
import type { FetchLike, GifCandidate, GifProvider, GifSearch } from "./types";

export const KLIPY_API = "https://api.klipy.com/api/v1";
/** KLIPY's smallest page. */
const KLIPY_MIN_PER_PAGE = 8;

type Rendition = { url?: unknown };
type KlipyItem = { id?: unknown; slug?: unknown; title?: unknown; file?: Record<string, { gif?: Rendition } | undefined> };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function toCandidate(item: KlipyItem): GifCandidate | null {
  const file = item.file ?? {};
  const pick = (...sizes: string[]) => sizes.map((s) => str(file[s]?.gif?.url)).find((u) => u !== null) ?? null;
  const url = pick("md", "hd", "sm");
  if (!url) return null;
  const id = item.id === undefined || item.id === null ? str(item.slug) : String(item.id);
  return { provider: "klipy", id: id ? id.slice(0, 200) : null, url, previewUrl: pick("sm", "xs") ?? null, alt: str(item.title)?.slice(0, 200) ?? "GIF" };
}

export class KlipyProvider implements GifProvider {
  readonly name = "klipy" as const;

  constructor(
    private readonly appKey: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  async search(input: GifSearch): Promise<GifCandidate[]> {
    const params = new URLSearchParams({
      q: input.query,
      per_page: String(Math.min(50, Math.max(KLIPY_MIN_PER_PAGE, input.limit))),
      page: String(Math.max(0, input.page) + 1),
      content_filter: "high",
      format_filter: "gif",
    });
    if (input.customerId) params.set("customer_id", input.customerId);
    const res = await this.fetchImpl(`${KLIPY_API}/${encodeURIComponent(this.appKey)}/gifs/search?${params}`, { signal: input.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`KLIPY answered ${res.status}`);
    const body = (await res.json()) as { result?: unknown; data?: { data?: unknown } };
    const items = body?.data?.data;
    if (!Array.isArray(items)) throw new Error("KLIPY answered without results");
    return items.flatMap((item) => {
      const c = item && typeof item === "object" ? toCandidate(item as KlipyItem) : null;
      return c ? [c] : [];
    });
  }
}
