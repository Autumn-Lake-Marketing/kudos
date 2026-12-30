/**
 * The brand kit (pure): one name, one logo and two colours, set in Admin > Settings > Branding and
 * used on QR pages, posters and the QR images. Colours are "#rrggbb" (lowercase, like the
 * database's check). A QR code is always dark modules on a light background (scanners need it): the
 * primary colour draws the modules only when it's dark enough on white, otherwise near-black does.
 */
import type { Settings } from "@/lib/domain/types";

export const DEFAULT_BRAND_NAME = "Kudos";
export const DEFAULT_PRIMARY = "#5b45c9";
export const DEFAULT_ACCENT = "#f5b72f";
export const QR_FALLBACK_DARK = "#111111";
export const QR_LIGHT = "#ffffff";
export const MAX_BRAND_NAME = 60;

/** Text and QR modules need this contrast on white (WCAG AA for normal text). */
export const MIN_CONTRAST = 4.5;

export interface Brand {
  name: string;
  primary: string;
  accent: string;
  logoPath: string | null;
}

const HEX = /^#[0-9a-f]{6}$/;

/** "#ABC" / "abcdef" / "#AbCdEf" → "#aabbcc" / "#abcdef"; null when it isn't a colour. */
export function normalizeHex(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let v = raw.trim().toLowerCase();
  if (!v.startsWith("#")) v = `#${v}`;
  if (/^#[0-9a-f]{3}$/.test(v)) v = `#${[...v.slice(1)].map((c) => c + c).join("")}`;
  return HEX.test(v) ? v : null;
}

export function isHexColor(value: string): boolean {
  return HEX.test(value);
}

/** The brand as shown, with defaults for anything not set. */
export function brandOf(settings: Pick<Settings, "brandName" | "brandPrimary" | "brandAccent" | "brandLogoPath">): Brand {
  return {
    name: settings.brandName?.trim() || DEFAULT_BRAND_NAME,
    primary: normalizeHex(settings.brandPrimary) ?? DEFAULT_PRIMARY,
    accent: normalizeHex(settings.brandAccent) ?? DEFAULT_ACCENT,
    logoPath: settings.brandLogoPath ?? null,
  };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of "#rrggbb". */
export function luminance(hex: string): number {
  const v = normalizeHex(hex) ?? "#000000";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
  return 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);
}

/** WCAG contrast ratio between two colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text on a colour: white or near-black, whichever reads better. */
export function textOn(background: string): "#ffffff" | "#111111" {
  return contrastRatio("#ffffff", background) >= contrastRatio("#111111", background) ? "#ffffff" : "#111111";
}

/** The QR image's colours: dark modules on white, always. */
export function qrColors(brand: Pick<Brand, "primary">): { dark: string; light: string } {
  const dark = contrastRatio(brand.primary, QR_LIGHT) >= MIN_CONTRAST ? brand.primary : QR_FALLBACK_DARK;
  return { dark, light: QR_LIGHT };
}

/** The Branding page's warnings (empty = fine). */
export function contrastWarnings(brand: Pick<Brand, "primary" | "accent">): string[] {
  const warnings: string[] = [];
  if (contrastRatio(brand.primary, QR_LIGHT) < MIN_CONTRAST) {
    warnings.push("The primary colour is light on white, so QR codes are printed in near-black instead, and buttons get dark text.");
  }
  if (contrastRatio(brand.accent, brand.primary) < 1.5) warnings.push("The accent is hard to tell apart from the primary colour.");
  return warnings;
}

/** The Branding form's fields; problems name the field. */
export function parseBrandForm(fields: { name: string; primary: string; accent: string }):
  | { ok: true; value: { brandName: string | null; brandPrimary: string | null; brandAccent: string | null } }
  | { ok: false; message: string } {
  const name = fields.name.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if ([...name].length > MAX_BRAND_NAME) return { ok: false, message: `Keep the name to ${MAX_BRAND_NAME} characters.` };
  const primary = fields.primary.trim() ? normalizeHex(fields.primary) : null;
  const accent = fields.accent.trim() ? normalizeHex(fields.accent) : null;
  if (fields.primary.trim() && !primary) return { ok: false, message: "The primary colour must look like #5b45c9." };
  if (fields.accent.trim() && !accent) return { ok: false, message: "The accent colour must look like #f5b72f." };
  return { ok: true, value: { brandName: name || null, brandPrimary: primary, brandAccent: accent } };
}
