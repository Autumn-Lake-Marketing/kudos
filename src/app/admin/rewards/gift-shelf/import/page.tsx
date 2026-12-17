import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GiftPhotoImport } from "@/components/admin/GiftPhotoImport";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { PHOTO_HINT_TEXT } from "@/lib/points/prize-photos";
import { checkGiftImportAction, importGiftPhotosAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Import gift photos" };
// One gift's photos per request, uploaded to Storage before the answer.
export const maxDuration = 60;

/**
 * Admin > Rewards > Gift shelf > Import photos (super admins and owners only): photos and
 * descriptions for the starter shelf's premium gifts from a local folder, one gift per request.
 */
export default async function GiftPhotoImportPage() {
  const admin = await requireAdminPage("/admin/rewards/gift-shelf/import");
  if (!canManageGiving(admin)) notFound();
  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/rewards/gift-shelf">Gift shelf</Link> <span aria-hidden="true">/</span> Import photos
      </nav>
      <h1>Import gift photos</h1>
      <section className="card">
        <p>
          Pick a folder with <code>descriptions.json</code> and one folder of photos per gift (<code>jbl-go-4/01.jpg</code>, <code>02.jpg</code>…; 01 is the cover).
          Each gift is matched by its shelf key; a key no gift has is reported, never added. Only premium gifts are changed.
        </p>
        <p className="muted small">
          {PHOTO_HINT_TEXT} Gifts that already have uploaded photos are skipped unless you tick Replace existing photos (which swaps that
          gift&apos;s photos only). The description becomes the text, a blank line, then one line per highlight. Files the JSON doesn&apos;t list are ignored.
        </p>
        <GiftPhotoImport check={checkGiftImportAction} importGift={importGiftPhotosAction} />
      </section>
    </main>
  );
}
