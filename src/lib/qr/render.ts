import "server-only";
import type { KudosStore } from "@/lib/data/store";
import type { QrCode } from "@/lib/domain/types";
import { brandOf, type Brand } from "./brand";
import { qrPublicUrl } from "./config";
import { isLogoPath, logoContentType } from "./logo";

export interface QrImageInputs {
  url: string;
  brand: Brand;
  /** The logo as a data: URL (read through the caller's store: an admin's session), or null. */
  logoDataUri: string | null;
  logoIsWebp: boolean;
}

/** What the QR image, the poster and the admin preview need. Null without a public URL. */
export async function qrImageInputs(store: KudosStore, code: Pick<QrCode, "token">, origin: string | null): Promise<QrImageInputs | null> {
  const url = qrPublicUrl(code.token, origin);
  if (!url) return null;
  const settings = await store.getSettings();
  const brand = brandOf(settings);
  let logoDataUri: string | null = null;
  if (brand.logoPath && isLogoPath(brand.logoPath)) {
    const file = await store.readBrandLogo(brand.logoPath).catch(() => null);
    // At most 1 MB (the bucket's limit); the type comes from the saved path (checked on upload).
    if (file && file.data.byteLength > 0 && file.data.byteLength <= 1024 * 1024) {
      logoDataUri = `data:${logoContentType(brand.logoPath)};base64,${Buffer.from(file.data).toString("base64")}`;
    }
  }
  return { url, brand, logoDataUri, logoIsWebp: Boolean(brand.logoPath?.endsWith(".webp")) };
}

/** A file name for downloads: the label, letters and digits only. */
export function downloadName(label: string, ext: "png" | "svg"): string {
  const base = label.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 40) || "qr-code";
  return `kudos-qr-${base}.${ext}`;
}
