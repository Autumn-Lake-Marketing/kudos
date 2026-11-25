import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { KUDOS_TYPE_IMAGE_BUCKET } from "@/lib/config";
import { supabaseUrl } from "@/lib/supabase/env";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;

/**
 * The type's image as a data URL, or null (the card is drawn without it). Only two sources, never
 * any other host: the built-in art (read from public/kudos-types, no HTTP) and the public
 * kudos-type-images bucket of our own Supabase project (no redirects, a timeout, at most 2 MB).
 */
export async function cardImageData(src: string | null): Promise<string | null> {
  if (!src) return null;
  try {
    const builtin = /^\/kudos-types\/([a-z0-9-]{1,40})\.svg$/.exec(src);
    if (builtin) {
      const bytes = await readFile(path.join(process.cwd(), "public", "kudos-types", `${builtin[1]}.svg`));
      return `data:image/svg+xml;base64,${bytes.toString("base64")}`;
    }
    // Demo mode's in-memory uploads come as data URLs (never from a request).
    const inline = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(src);
    if (inline) return Buffer.from(inline[2]!, "base64").length <= MAX_IMAGE_BYTES ? src : null;
    const supabase = supabaseUrl();
    if (!supabase) return null;
    const url = new URL(src);
    const bucket = new URL(`/storage/v1/object/public/${KUDOS_TYPE_IMAGE_BUCKET}/`, supabase);
    if (url.origin !== bucket.origin || !url.pathname.startsWith(bucket.pathname) || url.protocol !== "https:") return null;
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000), cache: "force-cache" });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!IMAGE_TYPES.test(type) || Number(res.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_IMAGE_BYTES) return null;
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
