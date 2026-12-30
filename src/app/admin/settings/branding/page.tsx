import type { Metadata } from "next";
import { BrandingEditor } from "@/components/admin/BrandingEditor";
import { requireAdminPage } from "@/lib/auth/guards";
import { getAdminDeps } from "@/lib/data";
import { brandOf } from "@/lib/qr/brand";
import { LOGO_HINT_TEXT } from "@/lib/qr/logo";
import { saveBrandingAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Branding" };

/**
 * Admin > Settings > Branding (every admin): one brand kit for QR code pages, posters and the QR
 * images: a name, a logo and two colours, with a live preview and a contrast warning.
 */
export default async function BrandingPage() {
  await requireAdminPage("/admin/settings/branding");
  const { store } = await getAdminDeps();
  const settings = await store.getSettings();
  const brand = brandOf(settings);
  // A short-lived link made with the admin's own session (the bucket is private).
  const logoUrl = settings.brandLogoPath ? await store.brandLogoUrl(settings.brandLogoPath).catch(() => null) : null;
  return (
    <main>
      <h1>Branding</h1>
      <p className="muted">
        Used on QR code pages, printed posters and the QR images you download. Teammates and visitors see the name, logo and colours when they
        scan a code.
      </p>
      <BrandingEditor
        action={saveBrandingAction}
        saved={{ name: settings.brandName ?? "", primary: settings.brandPrimary ?? "", accent: settings.brandAccent ?? "" }}
        brand={brand}
        logoUrl={logoUrl}
        logoHint={LOGO_HINT_TEXT}
        logoIsWebp={Boolean(settings.brandLogoPath?.endsWith(".webp"))}
      />
    </main>
  );
}
