import type { CSSProperties } from "react";
import { DEFAULT_ACCENT, DEFAULT_BRAND_NAME, DEFAULT_PRIMARY, qrColors, textOn, type Brand } from "@/lib/qr/brand";

/**
 * The public QR page's own frame (no sidebar or member chrome): the brand bar with the logo and
 * name, then the content, in the brand's colours (a light primary keeps dark text; headings use
 * the colour only when it reads on white). `brand` null: the plain look of the generic page.
 */
export function QrShell({ brand, logoUrl, children }: { brand: Brand | null; logoUrl: string | null; children: React.ReactNode }) {
  const primary = brand?.primary ?? DEFAULT_PRIMARY;
  const style = {
    "--qr-primary": primary,
    "--qr-on-primary": textOn(primary),
    "--qr-accent": brand?.accent ?? DEFAULT_ACCENT,
    "--qr-ink": qrColors({ primary }).dark,
  } as CSSProperties;
  return (
    <div className="qr-page always-light" style={style}>
      <header className="qr-bar">
        {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed Storage link */}
        {logoUrl ? <img src={logoUrl} alt="" className="qr-logo" /> : null}
        <span className="qr-brand">{brand?.name ?? DEFAULT_BRAND_NAME}</span>
      </header>
      <main className="qr-main">{children}</main>
      <footer className="qr-footer">Recognition by Kudos</footer>
    </div>
  );
}
