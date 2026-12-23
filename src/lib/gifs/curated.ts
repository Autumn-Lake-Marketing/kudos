/**
 * The type's curated GIFs as the form offers them: active ones in the admins' order, three at a
 * time, Shuffle moving on through the type's set and wrapping around. Pure.
 */
import type { CuratedGif } from "@/lib/domain/types";
import { absoluteGifUrl, isAllowedGifUrl } from "./hosts";
import type { GifCandidate, GifEnv } from "./types";

export const GIFS_PER_PAGE = 3;

/** Active curated GIFs as candidates (absolute https URLs on the allowlist; others left out). */
export function curatedCandidates(gifs: readonly CuratedGif[], urlOf: (gif: CuratedGif) => string | null, env: GifEnv): GifCandidate[] {
  return [...gifs]
    .filter((g) => g.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .flatMap((g) => {
      const url = absoluteGifUrl(urlOf(g), env);
      if (!url || !isAllowedGifUrl(url, env)) return [];
      return [{ provider: "curated" as const, id: g.id, url, previewUrl: null, alt: g.alt.trim() || "GIF" }];
    });
}

/**
 * One page of `size` starting at `offset`, wrapping around the end (5 GIFs, offset 3: the 4th,
 * the 5th and the 1st). `nextOffset` is where Shuffle goes; `canShuffle` only when there are more
 * than fit on one page.
 */
export function pageOf<T>(items: readonly T[], offset: number, size = GIFS_PER_PAGE): { items: T[]; offset: number; nextOffset: number; canShuffle: boolean } {
  const n = items.length;
  if (n === 0) return { items: [], offset: 0, nextOffset: 0, canShuffle: false };
  if (n <= size) return { items: [...items], offset: 0, nextOffset: 0, canShuffle: false };
  const start = ((Number.isSafeInteger(offset) ? offset : 0) % n + n) % n;
  const page = Array.from({ length: size }, (_, i) => items[(start + i) % n]!);
  return { items: page, offset: start, nextOffset: (start + size) % n, canShuffle: true };
}
