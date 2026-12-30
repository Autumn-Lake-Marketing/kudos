/**
 * The Tremendous catalogue for the admin's gift-card picker: GET /products (USD), kept in memory
 * for an hour so browsing and saving don't call Tremendous each time; "Refresh catalog" reloads
 * it. Server-only: the API key never leaves the server (product logos are public image URLs).
 * Off, or on without a key: nothing is fetched and the picker says why.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { Env } from "../provider";
import { CATALOG_CURRENCY, toCatalogProduct, type CatalogProduct } from "./catalog-items";
import { TremendousApiError, TremendousClient, type FetchLike } from "./client";
import { tremendousConfig, tremendousEnabled } from "./config";

export const CATALOG_TTL_MS = 60 * 60 * 1000;

export type CatalogResult =
  | { state: "off"; message: string }
  | { state: "unconfigured"; message: string }
  | { state: "error"; message: string }
  /** `warning`: this refresh failed, so this is the last catalogue that loaded. */
  | { state: "ok"; products: CatalogProduct[]; fetchedAt: Date; warning?: string };

export const CATALOG_OFF_MESSAGE =
  "Turn on Tremendous in Settings to browse the catalog. Until then gift cards are bought by hand, and you can still type a product ID under Advanced.";

let cache: { key: string; products: CatalogProduct[]; fetchedAt: number } | null = null;

/** For tests. */
export function clearCatalogCache() {
  cache = null;
}

/** An admin-safe explanation of a failed catalogue load (no key, no stack trace). */
function catalogError(error: unknown): string {
  if (error instanceof TremendousApiError) {
    if (error.kind === "timeout") return "Tremendous didn't answer in time, so the catalog couldn't load. Try “Refresh catalog” in a minute.";
    if (error.kind === "network") return "Couldn't reach Tremendous to load the catalog. Try “Refresh catalog” in a minute.";
    if (error.kind === "response") return "Tremendous sent a catalog we couldn't read. Try “Refresh catalog” in a minute.";
    if (error.status === 401) return "Tremendous didn't accept the API key (401), so the catalog couldn't load. Check KUDOS_TREMENDOUS_API_KEY in Vercel.";
    if (error.status === 429) return "Tremendous is limiting how fast we can call it (429). Wait a minute, then try “Refresh catalog”.";
    if (error.status !== null && error.status >= 500) return `Tremendous had a server problem (${error.status}) loading the catalog. Try “Refresh catalog” in a few minutes.`;
    return `Couldn't load the Tremendous catalog. ${error.message}`;
  }
  return "Something unexpected went wrong loading the Tremendous catalog. Try “Refresh catalog” in a minute.";
}

/**
 * Every USD product (all categories; the picker shows gift cards, saving checks any product id
 * against it). Cached per account (base URL + a hash of the key, never the key itself).
 */
export async function loadCatalog(
  env: Env,
  options: { refresh?: boolean; now?: () => number; fetchImpl?: FetchLike } = {},
): Promise<CatalogResult> {
  if (!tremendousEnabled(env)) return { state: "off", message: CATALOG_OFF_MESSAGE };
  const config = tremendousConfig(env);
  if (!config.ok) {
    return { state: "unconfigured", message: `Tremendous is turned on but not set up (${config.problems.join("; ")}), so the catalog can't load. See Settings → Fulfillment providers.` };
  }
  const now = (options.now ?? Date.now)();
  const key = `${config.config.baseUrl}|${createHash("sha256").update(config.config.apiKey).digest("hex").slice(0, 16)}`;
  const cached = cache?.key === key ? cache : null;
  if (cached && !options.refresh && now - cached.fetchedAt < CATALOG_TTL_MS) {
    return { state: "ok", products: cached.products, fetchedAt: new Date(cached.fetchedAt) };
  }
  try {
    const products = (await new TremendousClient(config.config, options.fetchImpl).listProducts({ currency: CATALOG_CURRENCY }))
      .map(toCatalogProduct)
      .filter((p): p is CatalogProduct => p !== null);
    cache = { key, products, fetchedAt: now };
    return { state: "ok", products, fetchedAt: new Date(now) };
  } catch (error) {
    const message = catalogError(error);
    // Better an hour-old catalogue than none: keep showing it, and say the refresh failed.
    if (cached) return { state: "ok", products: cached.products, fetchedAt: new Date(cached.fetchedAt), warning: message };
    return { state: "error", message };
  }
}

/** A product by id from a loaded catalogue (null when it isn't there or the catalogue didn't load). */
export function catalogProduct(result: CatalogResult, id: string | null | undefined): CatalogProduct | null {
  if (result.state !== "ok" || !id) return null;
  return result.products.find((p) => p.id === id) ?? null;
}
