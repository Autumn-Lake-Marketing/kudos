/**
 * The one GIF host allowlist: our own Supabase Storage (the kudos-type-images bucket's public
 * files), our own site's /kudos-gifs/ art, and the GIF services' media hosts. Every GIF URL the
 * form offers, saves or shows, and every URL an admin attaches, must pass it. Pure.
 */
import type { GifEnv, GifServiceName } from "./types";
import { KUDOS_TYPE_IMAGE_BUCKET } from "@/lib/config";

/** Where each GIF service serves its media (KLIPY's network requirements; GIPHY's media hosts). */
export const PROVIDER_MEDIA_HOSTS: Readonly<Record<GifServiceName, readonly string[]>> = {
  klipy: ["static.klipy.com", "static1.klipy.com", "static2.klipy.com"],
  giphy: ["media.giphy.com", "media0.giphy.com", "media1.giphy.com", "media2.giphy.com", "media3.giphy.com", "media4.giphy.com", "i.giphy.com"],
};

export const MAX_GIF_URL_LENGTH = 1000;

/** The public path of an uploaded type image or GIF in our Storage. */
export const STORAGE_GIF_PATH = `/storage/v1/object/public/${KUDOS_TYPE_IMAGE_BUCKET}/`;
/** Our own placeholder art on the site. */
export const SITE_GIF_PATH = "/kudos-gifs/";

function hostOf(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    return new URL(url.trim()).host.toLowerCase();
  } catch {
    return null;
  }
}

function parseHttps(url: string): URL | null {
  if (typeof url !== "string" || url.length > MAX_GIF_URL_LENGTH || /\s/.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
    // A path that doesn't decode (a stray "%"), or that climbs out with "..", is never a GIF of ours.
    if (decodeURIComponent(parsed.pathname).includes("..")) return null;
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  return parsed;
}

/** May this URL be offered, saved or shown as a GIF? https, no credentials or port, on the allowlist (and our own hosts only for their GIF paths). */
export function isAllowedGifUrl(url: string, env: GifEnv): boolean {
  const parsed = parseHttps(url);
  if (!parsed) return false;
  const host = parsed.host.toLowerCase();
  if (host === hostOf(env.NEXT_PUBLIC_SUPABASE_URL)) return parsed.pathname.startsWith(`${STORAGE_GIF_PATH}gifs/`);
  if (host === hostOf(env.NEXT_PUBLIC_SITE_URL)) return parsed.pathname.startsWith(SITE_GIF_PATH);
  return Object.values(PROVIDER_MEDIA_HOSTS).some((hosts) => hosts.includes(host));
}

/** An admin's "attach by URL": a .gif on a GIF service's media host (our own files are uploaded instead). */
export function isAttachableGifUrl(url: string): boolean {
  const parsed = parseHttps(url.trim());
  if (!parsed || !/\.gif$/i.test(parsed.pathname)) return false;
  const host = parsed.host.toLowerCase();
  return Object.values(PROVIDER_MEDIA_HOSTS).some((hosts) => hosts.includes(host));
}

/** A curated GIF's URL as Slack and the feed load it: site paths become absolute (needs the site URL). */
export function absoluteGifUrl(url: string | null, env: GifEnv): string | null {
  if (!url) return null;
  if (url.startsWith(SITE_GIF_PATH)) {
    const base = env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
    return base ? `${base}${url}` : null;
  }
  return url;
}

/** The public part of the GIF environment (for pages: the Storage and site hosts only). */
export function publicGifEnv(): GifEnv {
  return { NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL };
}

/**
 * Where the web feed loads a kudos's GIF from: only an https URL on the allowlist (null otherwise),
 * and our own site's art as a path on this site.
 */
export function feedGifSrc(url: string | null | undefined, env: GifEnv): string | null {
  if (!url || !isAllowedGifUrl(url, env)) return null;
  const parsed = new URL(url);
  return parsed.host.toLowerCase() === hostOf(env.NEXT_PUBLIC_SITE_URL) ? parsed.pathname : url;
}
