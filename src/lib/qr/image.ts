/**
 * The QR image (pure; no network): the code's matrix from `qrcode` (MIT) at error correction H
 * (30% of it can be covered, so a logo fits in the middle), drawn as SVG dark modules on white with
 * a 4-module quiet zone, the logo on a white square in the middle (at most a fifth of the width),
 * and the brand frame around it with the brand's name under the code. The modules are the brand's
 * primary colour only when it's dark enough on white (qrColors()), otherwise near-black.
 */
import QRCode from "qrcode";
import { qrColors, textOn, type Brand } from "./brand";
import { xmlEscape } from "./text";

export const QUIET_MODULES = 4;
/** The logo's white square, as a share of the code's width (H corrects up to 30% damage; this is about 4% of the area). */
export const LOGO_SHARE = 0.2;

export interface QrMatrix {
  size: number;
  isDark(row: number, col: number): boolean;
}

/** The QR matrix for a URL (error correction H). */
export function qrMatrix(text: string): QrMatrix {
  const code = QRCode.create(text, { errorCorrectionLevel: "H" });
  const { size, data } = code.modules;
  return { size, isDark: (row, col) => data[row * size + col] === 1 };
}

/** One path for every dark module (1 unit each), for an SVG of size × size units. */
export function modulePath(matrix: QrMatrix): string {
  const parts: string[] = [];
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      if (!matrix.isDark(row, col)) continue;
      // Runs of dark modules in a row are one rectangle.
      let end = col;
      while (end + 1 < matrix.size && matrix.isDark(row, end + 1)) end++;
      parts.push(`M${col} ${row}h${end - col + 1}v1h-${end - col + 1}z`);
      col = end;
    }
  }
  return parts.join("");
}

/** The bare code: dark modules on white with the quiet zone, no frame or logo (the PNG layers the logo itself). */
export function qrCodeSvg(url: string, brand: Pick<Brand, "primary">, options: { logoGap?: boolean } = {}): string {
  const matrix = qrMatrix(url);
  const colors = qrColors(brand);
  const full = matrix.size + QUIET_MODULES * 2;
  const gap = options.logoGap ? logoBox(full) : null;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" width="${full * 10}" height="${full * 10}" shape-rendering="crispEdges">`,
    `<rect width="${full}" height="${full}" fill="${colors.light}"/>`,
    `<path transform="translate(${QUIET_MODULES} ${QUIET_MODULES})" fill="${colors.dark}" d="${modulePath(matrix)}"/>`,
    gap ? `<rect x="${gap.x}" y="${gap.y}" width="${gap.size}" height="${gap.size}" rx="${gap.size / 8}" fill="${colors.light}"/>` : "",
    `</svg>`,
  ].join("");
}

/** The logo's white square in a code `full` units wide (centred). */
export function logoBox(full: number): { x: number; y: number; size: number } {
  const size = Math.round(full * LOGO_SHARE * 100) / 100;
  const at = Math.round(((full - size) / 2) * 100) / 100;
  return { x: at, y: at, size };
}

export interface BrandedQrOptions {
  url: string;
  brand: Brand;
  /** The logo as a data: URL (png, jpeg or webp), or null. */
  logoDataUri?: string | null;
  /** Under the code (default: the brand's name). */
  caption?: string;
  /**
   * No logo image, but a letter in the logo's square (the PNG's stand-in for a WebP logo, which
   * the PNG renderer can't draw).
   */
  initial?: string | null;
}

/** Size of the branded image in SVG units (module = 10). */
export function brandedSize(url: string): { width: number; height: number; code: number; pad: number; caption: number } {
  const matrix = qrMatrix(url);
  const code = (matrix.size + QUIET_MODULES * 2) * 10;
  const pad = 40;
  const caption = 110;
  return { width: code + pad * 2, height: code + pad * 2 + caption, code, pad, caption };
}

/** The downloadable SVG: frame in the brand's primary colour, the code on white, the logo, the caption. */
export function brandedQrSvg(options: BrandedQrOptions): string {
  const matrix = qrMatrix(options.url);
  const colors = qrColors(options.brand);
  const { width, height, code, pad } = brandedSize(options.url);
  const unit = 10;
  const frame = options.brand.primary;
  const caption = xmlEscape((options.caption ?? options.brand.name).slice(0, 60));
  const box = logoBox(matrix.size + QUIET_MODULES * 2);
  const logo = options.logoDataUri && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(options.logoDataUri) ? options.logoDataUri : null;
  const initial = !logo && options.initial ? xmlEscape([...options.initial.trim()][0]?.toUpperCase() ?? "") : "";
  const inner = (box.size - 0.8) * unit;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" rx="36" fill="${frame}"/>`,
    `<rect x="${pad}" y="${pad}" width="${code}" height="${code}" rx="20" fill="${colors.light}"/>`,
    `<path transform="translate(${pad + QUIET_MODULES * unit} ${pad + QUIET_MODULES * unit}) scale(${unit})" fill="${colors.dark}" shape-rendering="crispEdges" d="${modulePath(matrix)}"/>`,
    logo
      ? [
          `<rect x="${pad + box.x * unit}" y="${pad + box.y * unit}" width="${box.size * unit}" height="${box.size * unit}" rx="${(box.size * unit) / 8}" fill="${colors.light}"/>`,
          `<image x="${pad + (box.x + 0.4) * unit}" y="${pad + (box.y + 0.4) * unit}" width="${inner}" height="${inner}" preserveAspectRatio="xMidYMid meet" href="${logo}" xlink:href="${logo}"/>`,
        ].join("")
      : initial
        ? [
            `<rect x="${pad + box.x * unit}" y="${pad + box.y * unit}" width="${box.size * unit}" height="${box.size * unit}" rx="${(box.size * unit) / 8}" fill="${colors.light}"/>`,
            `<text x="${pad + (box.x + box.size / 2) * unit}" y="${pad + (box.y + box.size / 2) * unit}" dy="0.35em" text-anchor="middle" font-family="Inter, 'Helvetica Neue', Arial, sans-serif" font-size="${inner * 0.7}" font-weight="700" fill="${colors.dark}">${initial}</text>`,
          ].join("")
        : "",
    `<text x="${width / 2}" y="${pad + code + 72}" text-anchor="middle" font-family="Inter, 'Helvetica Neue', Arial, sans-serif" font-size="44" font-weight="700" fill="${textOn(frame)}">${caption}</text>`,
    `</svg>`,
  ].join("");
}
