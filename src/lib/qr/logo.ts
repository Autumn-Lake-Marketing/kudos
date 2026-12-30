/**
 * The brand logo upload (pure): PNG, JPEG or WebP only, told by the file's own bytes (never its
 * name or the browser's type; SVG and everything else is refused), up to 1 MB (the kudos-branding
 * bucket's limit).
 */
import { randomUUID } from "node:crypto";
import { sniffImageType } from "@/lib/points/prize-photos";

export const BRANDING_BUCKET = "kudos-branding";
export const MAX_LOGO_BYTES = 1024 * 1024;
export const LOGO_HINT_TEXT = "PNG, JPG or WebP, up to 1 MB. A square logo works best.";

const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
export type LogoType = keyof typeof EXT;

export type LogoCheck = { ok: true; contentType: LogoType; ext: (typeof EXT)[LogoType] } | { ok: false; message: string };

/** Checks an uploaded logo by its bytes. */
export function checkLogo(bytes: Uint8Array): LogoCheck {
  if (bytes.byteLength === 0) return { ok: false, message: "That file is empty." };
  if (bytes.byteLength > MAX_LOGO_BYTES) return { ok: false, message: "The logo is over 1 MB. Use a smaller file." };
  const type = sniffImageType(bytes.subarray(0, 16));
  if (type === "image/png" || type === "image/jpeg" || type === "image/webp") return { ok: true, contentType: type, ext: EXT[type] };
  return { ok: false, message: "The logo must be a PNG, JPG or WebP image." };
}

/** A new object path for the logo (settings.brand_logo_path's check: logo/<uuid>.<png|jpg|webp>). */
export function logoPath(ext: (typeof EXT)[LogoType]): string {
  return `logo/${randomUUID()}.${ext}`;
}

export function isLogoPath(path: string): boolean {
  return /^logo\/[0-9a-f-]{36}\.(png|jpg|webp)$/.test(path);
}

/** The content type of a saved logo, from its path. */
export function logoContentType(path: string): LogoType {
  return path.endsWith(".png") ? "image/png" : path.endsWith(".webp") ? "image/webp" : "image/jpeg";
}
