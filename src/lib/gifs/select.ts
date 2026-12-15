/**
 * Which GIFs the form offers, and from where: a GIF service (only when one is on and keyed) →
 * the type's curated GIFs → none. Any service problem (an error, a timeout after 2 seconds, a
 * refusal, nothing found, odd JSON, a host off the allowlist) falls through to the curated GIFs.
 * Never throws, so a GIF problem never stops a kudos. Nothing a service returns is cached or
 * stored here; only the one GIF the giver picks is saved with the kudos.
 */
import { pageOf, GIFS_PER_PAGE } from "./curated";
import { isAllowedGifUrl } from "./hosts";
import { gifCustomerId, gifProvider } from "./provider";
import { gifQuery } from "./query";
import type { FetchLike, GifCandidate, GifEnv, GifServiceName } from "./types";

export const GIF_TIMEOUT_MS = 2000;

export interface GifSelection {
  source: "provider" | "curated" | "none";
  /** At most three. */
  candidates: GifCandidate[];
  /** The page shown (curated: the offset into the set; provider: the page number). */
  offset: number;
  /** Where Shuffle goes next (null: no Shuffle). */
  nextOffset: number | null;
  /** The service whose results these are (attribution), when source is "provider". */
  service: GifServiceName | null;
}

export interface SelectGifsInput {
  /** The picked type (no type: no GIFs). */
  type: { title: string; gifKeywords: string } | null;
  /** The type's curated GIFs as candidates, in order (curatedCandidates()). */
  curated: readonly GifCandidate[];
  /** What's in the message box (only keywords from it are sent, and only with matchMessage). */
  message: string;
  matchMessage: boolean;
  /** A search the giver typed (provider mode only). */
  search?: string | null;
  /** Shuffle: the page / offset to show. */
  offset?: number;
  /** The giver's Kudos person id (hashed before it's sent). */
  personId?: string | null;
  env: GifEnv;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

const NONE: GifSelection = { source: "none", candidates: [], offset: 0, nextOffset: null, service: null };

function curatedSelection(curated: readonly GifCandidate[], offset: number): GifSelection {
  const page = pageOf(curated, offset);
  if (page.items.length === 0) return NONE;
  return { source: "curated", candidates: page.items, offset: page.offset, nextOffset: page.canShuffle ? page.nextOffset : null, service: null };
}

export async function selectGifs(input: SelectGifsInput): Promise<GifSelection> {
  try {
    if (!input.type) return NONE;
    const offset = Math.max(0, Number.isSafeInteger(input.offset) ? input.offset! : 0);
    const provider = gifProvider(input.env, input.fetchImpl);
    if (provider) {
      try {
        const query = gifQuery({ type: input.type, message: input.message, matchMessage: input.matchMessage, search: input.search });
        if (query) {
          const found = await provider.search({
            query,
            page: offset,
            limit: GIFS_PER_PAGE,
            customerId: gifCustomerId(input.personId, input.env),
            signal: AbortSignal.timeout(input.timeoutMs ?? GIF_TIMEOUT_MS),
          });
          const allowed = found.filter((c) => isAllowedGifUrl(c.url, input.env) && (c.previewUrl === null || isAllowedGifUrl(c.previewUrl, input.env)));
          if (allowed.length > 0) {
            return { source: "provider", candidates: allowed.slice(0, GIFS_PER_PAGE), offset, nextOffset: offset + 1, service: provider.name };
          }
        }
      } catch (error) {
        // Only the service and the error's name: never the query, the URL (it can hold the key) or the message.
        console.warn("GIF service unavailable; using curated GIFs", provider.name, error instanceof Error ? error.name : typeof error);
      }
      // A service page past the end, or a failure: the curated set from its start.
      return curatedSelection(input.curated, 0);
    }
    return curatedSelection(input.curated, offset);
  } catch (error) {
    console.warn("GIFs unavailable", error instanceof Error ? error.name : typeof error);
    return NONE;
  }
}
