import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { PhotoUploader } from "@/components/admin/PhotoUploader";
import { PrizeFields } from "@/components/admin/PrizeFields";
import { SortablePhotoList } from "@/components/admin/SortablePhotoList";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { providerEnv } from "@/lib/fulfillment/registry";
import { loadCatalog } from "@/lib/fulfillment/tremendous/catalog";
import { catalogPrizeId } from "@/lib/fulfillment/tremendous/sync-plan";
import { adminTitleFrom } from "@/lib/meta/page-titles";
import { TYPE_LABELS } from "@/lib/points/catalogue";
import { savedGiftCardProduct } from "@/lib/points/prize-form";
import { isPlaceholderImage, MAX_IMAGES_PER_PRIZE, PHOTO_HINT_TEXT, realImages } from "@/lib/points/prize-photos";
import { duplicatePrizeAction, refreshTremendousCatalogAction, removePrizeImageAction, savePrizeAction, setPrizeFlagsAction } from "../../points-actions";
import { addPrizePhotoAction, movePrizeImageAction, reorderPrizeImagesAction, savePrizeImageAltAction } from "../photo-actions";

export const dynamic = "force-dynamic";

/** The tab: its name (for an admin), else "Prize". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return adminTitleFrom("Prize", async (store) => (await store.getPrize(id))?.name);
}

export default async function EditPrizePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; copied?: string }>;
}) {
  const { id } = await params;
  await requireAdminPage(`/admin/prizes/${id}`);
  const store = await getUserStore();
  const [prize, settings] = await Promise.all([store.getPrize(id), store.getSettings()]);
  if (!prize) notFound();
  // Gift cards: the gift card list (cached; nothing is fetched when it's off).
  const [urls, catalog] = await Promise.all([
    store.prizeImageUrls(prize.images),
    prize.type === "gift_card" ? loadCatalog(providerEnv()) : Promise.resolve(null),
  ]);
  const query = await searchParams;
  // A card the catalog sync added: its name, description and picture follow Tremendous.
  const product = prize.type === "gift_card" ? savedGiftCardProduct(prize) : null;
  // (Archived cards are never touched by the sync.)
  const synced = product !== null && prize.id === catalogPrizeId(product) && !prize.isArchived;
  const real = realImages(prize.images);

  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/prizes">Prizes</Link> / {prize.name}
      </nav>
      {query.saved ? <div className="notice success">Prize saved{!prize.isPublished ? " as a draft" : prize.isArchived ? " (archived, so not in the shop)" : prize.stockHidden ? " (hidden from the shop for now)" : " and live in the shop"}.</div> : null}
      {query.copied ? <div className="notice success">This is a copy (unpublished). Edit it, then publish when it&apos;s ready.</div> : null}
      <div className="toolbar">
        <h1>{prize.name}</h1>
        <span className="pill">{TYPE_LABELS[prize.type]}</span>
        {prize.isFeatured && !prize.isArchived ? <span className="pill featured">Featured</span> : null}
        {prize.isArchived ? (
          <span className="status-badge status-declined">Archived</span>
        ) : !prize.isPublished ? (
          <span className="status-badge status-requested">Draft</span>
        ) : prize.stockHidden ? (
          // Hidden by the catalog sync (its Tremendous product is gone) or, for a premium gift, a price check.
          <span className="status-badge status-requested">{prize.type === "gift_card" ? "Hidden: Tremendous can't sell it now" : "Hidden: stock"}</span>
        ) : (
          <span className="status-badge status-delivered">In the shop</span>
        )}
        <div className="toolbar-end">
          {prize.isPublished && !prize.isArchived && !prize.stockHidden ? (
            <Link href={`/rewards/${prize.id}`} className="button ghost">
              View in shop
            </Link>
          ) : null}
          <ActionForm action={duplicatePrizeAction} submitLabel="Duplicate" variant="secondary" className="inline-action">
            <input type="hidden" name="id" value={prize.id} />
          </ActionForm>
          {!prize.isArchived ? (
            <ActionForm action={setPrizeFlagsAction} submitLabel={prize.isFeatured ? "Unfeature" : "Feature"} variant="secondary" className="inline-action">
              <input type="hidden" name="id" value={prize.id} />
              <input type="hidden" name="change" value={prize.isFeatured ? "unfeature" : "feature"} />
            </ActionForm>
          ) : null}
          <ActionForm action={setPrizeFlagsAction} submitLabel={prize.isArchived ? "Restore" : "Archive"} variant="secondary" className="inline-action">
            <input type="hidden" name="id" value={prize.id} />
            <input type="hidden" name="change" value={prize.isArchived ? "unarchive" : "archive"} />
          </ActionForm>
        </div>
      </div>
      {synced ? (
        <p className="muted">
          Added by the gift card sync: its name, description and picture follow Tremendous each day. Your amounts, points and
          the publish switch are yours.
        </p>
      ) : null}

      <section className="card" id="photos">
        <h2>
          Photos <span className="muted small">{real.length} of {MAX_IMAGES_PER_PRIZE}</span>
        </h2>
        <p className="muted small">{PHOTO_HINT_TEXT} The first photo is the cover in Rewards.</p>
        {prize.images.length > 0 ? (
          <SortablePhotoList
            save={reorderPrizeImagesAction.bind(null, prize.id)}
            photos={prize.images.map((img, i) => ({
              id: img.id,
              label: `Photo ${i + 1}`,
              content: (
                <div className="photo-row-body">
                  <PrizeImage src={urls.get(img.id)} alt={img.alt} type={prize.type} className="photo-thumb" />
                  <div className="photo-row-fields">
                    <p className="small">
                      {i === 0 ? <span className="pill ok">Cover</span> : <span className="muted">Photo {i + 1}</span>}{" "}
                      <span className="muted">· {isPlaceholderImage(img) ? "Placeholder (goes when you add a photo)" : img.storagePath ? "Uploaded" : "Link"}</span>
                    </p>
                    <ActionForm action={savePrizeImageAltAction} submitLabel="Save description" variant="secondary" className="inline-form photo-alt">
                      <input type="hidden" name="prizeId" value={prize.id} />
                      <input type="hidden" name="imageId" value={img.id} />
                      <label className="field inline">
                        <span>Photo description</span>
                        <input name="alt" maxLength={200} defaultValue={img.alt} />
                      </label>
                    </ActionForm>
                    <div className="row-actions">
                      {i > 0 ? (
                        <>
                          <ActionForm action={movePrizeImageAction} submitLabel="Make cover" variant="secondary" className="inline-action">
                            <input type="hidden" name="prizeId" value={prize.id} />
                            <input type="hidden" name="imageId" value={img.id} />
                            <input type="hidden" name="move" value="cover" />
                          </ActionForm>
                          <ActionForm action={movePrizeImageAction} submitLabel="Move up" variant="secondary" className="inline-action">
                            <input type="hidden" name="prizeId" value={prize.id} />
                            <input type="hidden" name="imageId" value={img.id} />
                            <input type="hidden" name="move" value="up" />
                          </ActionForm>
                        </>
                      ) : null}
                      {i < prize.images.length - 1 ? (
                        <ActionForm action={movePrizeImageAction} submitLabel="Move down" variant="secondary" className="inline-action">
                          <input type="hidden" name="prizeId" value={prize.id} />
                          <input type="hidden" name="imageId" value={img.id} />
                          <input type="hidden" name="move" value="down" />
                        </ActionForm>
                      ) : null}
                      <ActionForm action={removePrizeImageAction} submitLabel="Remove" variant="secondary" className="inline-action">
                        <input type="hidden" name="imageId" value={img.id} />
                        <input type="hidden" name="prizeId" value={prize.id} />
                      </ActionForm>
                    </div>
                  </div>
                </div>
              ),
            }))}
          />
        ) : (
          <p className="muted small">No photos yet.</p>
        )}
        <PhotoUploader prizeId={prize.id} room={MAX_IMAGES_PER_PRIZE - real.length} upload={addPrizePhotoAction} />
      </section>

      <section className="card">
        <ActionForm action={savePrizeAction} submitLabel="Save changes" className="prize-form">
          <PrizeFields
            type={prize.type}
            prize={prize}
            dollarsPerPoint={settings.dollarsPerPoint}
            catalog={catalog}
            refreshCatalog={refreshTremendousCatalogAction}
          />
        </ActionForm>
      </section>
    </main>
  );
}
