/** The GIF layer's shapes (pure). Curated GIFs are the primary source; a GIF service is off by default. */
import type { GifProviderName } from "@/lib/domain/types";

/** One GIF the form can offer: where it's from, its id there, its URL (and a smaller preview), alt text. */
export interface GifCandidate {
  provider: GifProviderName;
  id: string | null;
  /** https, on the host allowlist (hosts.ts). Never altered from what the source gave. */
  url: string;
  previewUrl: string | null;
  alt: string | null;
}

/** A GIF service (only used when KUDOS_GIF_PROVIDER turns it on and its key is set). */
export type GifServiceName = "klipy" | "giphy";

export interface GifSearch {
  /** Keywords only, never the whole message (query.ts). */
  query: string;
  /** 0 = the first page, 1 = the next (Shuffle). */
  page: number;
  /** How many to return (at most). */
  limit: number;
  /** A hash of the giver's id (never a Slack id or an email), or null to send none. */
  customerId: string | null;
  signal?: AbortSignal;
}

export interface GifProvider {
  readonly name: GifServiceName;
  /** Results in the service's own order. Throws on any failure (select.ts falls back). */
  search(input: GifSearch): Promise<GifCandidate[]>;
}

/** The environment the GIF layer reads (names only; values live in Vercel). */
export interface GifEnv {
  KUDOS_GIF_PROVIDER?: string;
  KLIPY_APP_KEY?: string;
  GIPHY_API_KEY?: string;
  KUDOS_GIF_ID_SECRET?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SITE_URL?: string;
}

export type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;
