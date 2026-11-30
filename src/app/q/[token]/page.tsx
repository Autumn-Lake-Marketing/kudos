import type { Metadata } from "next";
import { QrForm } from "@/components/qr/QrForm";
import { QrShell } from "@/components/qr/QrShell";
import { requireUserPage } from "@/lib/auth/guards";
import { brandOf } from "@/lib/qr/brand";
import { DEFAULT_HEADLINES, DEFAULT_PROMPTS } from "@/lib/qr/codes";
import { turnstileKeys } from "@/lib/qr/config";
import { issueFormToken } from "@/lib/qr/form-token";
import { QR_TEXT, qrTeammate, resolveQrCode } from "@/lib/qr/public";
import { scopeChips } from "@/lib/qr/scope";
import { qrPath } from "@/lib/qr/token";
import { submitQrAction } from "./actions";

export const dynamic = "force-dynamic";

/** Never indexed; the token in the URL never leaves in a Referer header. */
export const metadata: Metadata = {
  title: "Recognize someone",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

/**
 * /q/<token>: a QR code's public page, outside the member layout (no sidebar), in the brand's
 * colours and logo. Any token that isn't an active code (unknown, rotated, switched off, or QR
 * pages not set up) gets the same generic page, unbranded, with nothing else read. Internal codes
 * need Google sign-in first and send a kudos from the signed-in teammate; external codes take a
 * visitor's name, optional organization and email, and always go to a moderator.
 */
export default async function QrPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const resolved = await resolveQrCode(token);
  if (!resolved) return <InactivePage />;
  const { code, store, key } = resolved;

  let meId: string | null = null;
  if (code.mode === "internal") {
    await requireUserPage(qrPath(token));
    const me = await qrTeammate();
    if (!me.ok) return <InactivePage title="This code is for teammates" hint={QR_TEXT.notTeammate} />;
    meId = me.person.id;
  }

  const settings = await store.getSettings();
  const brand = brandOf(settings);
  const [logoUrl, chips] = await Promise.all([
    brand.logoPath ? store.brandLogoUrl(brand.logoPath).catch(() => null) : Promise.resolve(null),
    code.scope === "everyone" ? Promise.resolve(null) : Promise.all([store.listPeople(), store.listGroups()]).then(([people, groups]) => scopeChips(code, people, groups, meId)),
  ]);
  const turnstile = code.mode === "external" ? turnstileKeys() : null;
  return (
    <QrShell brand={brand} logoUrl={logoUrl}>
      <h1 className="qr-headline">{code.headline ?? DEFAULT_HEADLINES[code.mode]}</h1>
      <p className="qr-prompt">{code.prompt ?? DEFAULT_PROMPTS[code.mode]}</p>
      <QrForm
        action={submitQrAction.bind(null, token)}
        token={token}
        mode={code.mode}
        formToken={issueFormToken({ key, codeId: code.id, now: new Date() })}
        chips={chips}
        turnstileSiteKey={turnstile?.siteKey ?? null}
      />
    </QrShell>
  );
}

/** The one page for every token that isn't an active code: no brand, no hint which. */
function InactivePage({ title = QR_TEXT.inactive, hint = QR_TEXT.inactiveHint }: { title?: string; hint?: string }) {
  return (
    <QrShell brand={null} logoUrl={null}>
      <h1 className="qr-headline">{title}</h1>
      <p className="qr-prompt">{hint}</p>
    </QrShell>
  );
}
