import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { brandOf, textOn } from "@/lib/qr/brand";
import { DEFAULT_HEADLINES, DEFAULT_PROMPTS } from "@/lib/qr/codes";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "QR poster" };

/**
 * A printable poster for one code (admins): the brand's logo and colours, the headline and prompt,
 * the code itself and how to use it. Printing hides the admin chrome (only the poster prints).
 */
export default async function QrPosterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireAdminPage(`/admin/recognition/qr-codes/${id}/poster`);
  const store = await getUserStore();
  const code = await store.getQrCode(id);
  if (!code) notFound();
  const settings = await store.getSettings();
  const brand = brandOf(settings);
  const logoUrl = brand.logoPath ? await store.brandLogoUrl(brand.logoPath).catch(() => null) : null;
  const base = `/admin/recognition/qr-codes/${code.id}`;
  const how =
    code.mode === "internal"
      ? "Point your phone's camera at the code, sign in with your work Slack account, pick a teammate and say thanks."
      : "Point your phone's camera at the code. No app or sign-in needed: pick who helped you and tell us what they did.";
  return (
    <main>
      <div className="toolbar no-print">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/admin/recognition/qr-codes">QR codes</Link> <span aria-hidden="true">/</span> <Link href={base}>{code.label}</Link>{" "}
          <span aria-hidden="true">/</span> Poster
        </nav>
        <div className="toolbar-end">
          <PrintButton label="Print poster" />
        </div>
      </div>
      {!code.active ? <p className="notice warn no-print">This code is off: scanning it shows that it isn&apos;t active.</p> : null}
      <article className="qr-poster always-light" style={{ borderColor: brand.primary }}>
        <header className="qr-poster-brand" style={{ background: brand.primary, color: textOn(brand.primary) }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed Storage link */}
          {logoUrl ? <img src={logoUrl} alt="" className="qr-poster-logo" /> : null}
          <span>{brand.name}</span>
        </header>
        <h1 className="qr-poster-headline">{code.headline ?? DEFAULT_HEADLINES[code.mode]}</h1>
        <p className="qr-poster-prompt">{code.prompt ?? DEFAULT_PROMPTS[code.mode]}</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- our own admin-only SVG route */}
        <img className="qr-poster-code" src={`${base}/qr.svg`} alt="QR code" />
        <p className="qr-poster-how" style={{ borderColor: brand.accent }}>
          {how}
        </p>
      </article>
    </main>
  );
}
