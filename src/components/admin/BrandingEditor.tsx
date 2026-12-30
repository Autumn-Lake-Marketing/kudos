"use client";

import { useEffect, useMemo, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ActionForm } from "@/components/ActionForm";
import { contrastWarnings, DEFAULT_ACCENT, DEFAULT_BRAND_NAME, DEFAULT_PRIMARY, MAX_BRAND_NAME, normalizeHex, qrColors, textOn, type Brand } from "@/lib/qr/brand";

/**
 * The Branding form with a live preview: the top of a QR page (logo, name, headline, button) and a
 * small code in the colours it will print in. A light primary colour gets a warning (codes are then
 * printed near-black, and buttons get dark text).
 */
export function BrandingEditor({
  action,
  saved,
  brand,
  logoUrl,
  logoHint,
  logoIsWebp,
}: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  saved: { name: string; primary: string; accent: string };
  brand: Brand;
  logoUrl: string | null;
  logoHint: string;
  logoIsWebp: boolean;
}) {
  const [name, setName] = useState(saved.name);
  const [primary, setPrimary] = useState(brand.primary);
  const [accent, setAccent] = useState(brand.accent);
  const [logo, setLogo] = useState<string | null>(logoUrl);
  const [remove, setRemove] = useState(false);
  const [webp, setWebp] = useState(logoIsWebp);

  useEffect(() => () => {
    if (logo?.startsWith("blob:")) URL.revokeObjectURL(logo);
  }, [logo]);

  const p = normalizeHex(primary) ?? DEFAULT_PRIMARY;
  const a = normalizeHex(accent) ?? DEFAULT_ACCENT;
  const warnings = useMemo(() => contrastWarnings({ primary: p, accent: a }), [p, a]);
  const dark = qrColors({ primary: p }).dark;
  const shown = remove ? null : logo;

  return (
    <div className="type-editor">
      <ActionForm action={action} submitLabel="Save branding" className="settings-form">
        <label className="field">
          <span>Name</span>
          <input name="brandName" maxLength={MAX_BRAND_NAME} value={name} onChange={(e) => setName(e.target.value)} placeholder={DEFAULT_BRAND_NAME} />
        </label>
        <div className="brand-colors">
          <label className="field">
            <span>Primary colour</span>
            <span className="color-pair">
              <input type="color" value={p} onChange={(e) => setPrimary(e.target.value)} aria-label="Pick the primary colour" />
              <input name="brandPrimary" size={9} value={primary} onChange={(e) => setPrimary(e.target.value)} pattern="#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?" placeholder={DEFAULT_PRIMARY} />
            </span>
          </label>
          <label className="field">
            <span>Accent colour</span>
            <span className="color-pair">
              <input type="color" value={a} onChange={(e) => setAccent(e.target.value)} aria-label="Pick the accent colour" />
              <input name="brandAccent" size={9} value={accent} onChange={(e) => setAccent(e.target.value)} pattern="#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?" placeholder={DEFAULT_ACCENT} />
            </span>
          </label>
        </div>
        <label className="field">
          <span>Logo ({logoHint}){logoUrl ? " Leave empty to keep the current one." : ""}</span>
          <input
            name="logo"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              setLogo(file ? URL.createObjectURL(file) : logoUrl);
              setWebp(file ? file.type === "image/webp" : logoIsWebp);
              setRemove(false);
            }}
          />
        </label>
        {logoUrl ? (
          <label className="check">
            <input type="checkbox" name="removeLogo" checked={remove} onChange={(e) => setRemove(e.target.checked)} /> Remove the logo
          </label>
        ) : null}
        {webp && shown ? <p className="muted small">A WebP logo shows on QR pages, posters and the SVG download; the PNG download shows your name&apos;s first letter in its place. Use a PNG or JPG to have it there too.</p> : null}
      </ActionForm>
      <aside className="type-preview" aria-label="Preview">
        <p className="muted small">Preview</p>
        <div className="brand-preview always-light" style={{ borderColor: p }}>
          <div className="brand-preview-bar" style={{ background: p, color: textOn(p) }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a blob: preview or a signed Storage link */}
            {shown ? <img src={shown} alt="" className="brand-preview-logo" /> : null}
            <strong>{name.trim() || DEFAULT_BRAND_NAME}</strong>
          </div>
          <div className="brand-preview-body">
            <p className="brand-preview-headline" style={{ color: dark }}>
              Thank someone on our team
            </p>
            <span className="brand-preview-chip" style={{ borderColor: a }}>
              Dana Lee
            </span>
            <span className="brand-preview-button" style={{ background: p, color: textOn(p) }}>
              Send
            </span>
          </div>
          <div className="brand-preview-qr" aria-hidden="true" style={{ background: p }}>
            <svg viewBox="0 0 7 7" width="72" height="72" shapeRendering="crispEdges">
              <rect width="7" height="7" fill="#ffffff" />
              <path fill={dark} d="M0 0h3v3h-3zM4 0h3v3h-3zM0 4h3v3h-3zM1 1h1v1h-1zM5 1h1v1h-1zM1 5h1v1h-1zM4 4h1v1h-1zM6 6h1v1h-1zM5 5h1v1h-1z" />
              <path fill="#ffffff" d="M1 1h1v1h-1zM5 1h1v1h-1zM1 5h1v1h-1z" />
            </svg>
          </div>
        </div>
        {warnings.length > 0 ? (
          <div className="notice warn" role="status">
            {warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </div>
        ) : (
          <p className="muted small">Good contrast: codes print in your primary colour on white.</p>
        )}
      </aside>
    </div>
  );
}
