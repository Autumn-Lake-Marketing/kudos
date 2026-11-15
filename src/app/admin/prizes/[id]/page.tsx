import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { CatalogCard } from "@/components/admin/CatalogCard";
import { PrizeFields } from "@/components/admin/PrizeFields";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { requireAdminPage } from "@/lib/auth/guards";
import { appTimezone } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import { providerEnv } from "@/lib/fulfillment/registry";
import { loadCatalog } from "@/lib/fulfillment/tremendous/catalog";
import { TYPE_LABELS } from "@/lib/points/catalogue";
import { duplicatePrizeAction, removePrizeImageAction, savePrizeAction, setPrizeFlagsAction } from "../../points-actions";

export const dynamic = "force-dynamic";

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
  // Gift cards: the Tremendous catalogue (cached; nothing is fetched when Tremendous is off).
  const [urls, catalog] = await Promise.all([
    store.prizeImageUrls(prize.images),
    prize.type === "gift_card" ? loadCatalog(providerEnv()) : Promise.resolve(null),
  ]);
  const query = await searchParams;

  return (
    <main>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/admin/prizes">Prizes</Link> / {prize.name}
      </nav>
      {query.saved ? <div className="notice success">Prize saved{prize.isPublished ? " and live in the shop" : " as a draft"}.</div> : null}
      {query.copied ? <div className="notice success">This is a copy (unpublished). Edit it, then publish when it&apos;s ready.</div> : null}
      <div className="toolbar">
        <h1>{prize.name}</h1>
        <span className="pill">{TYPE_LABELS[prize.type]}</span>
        {prize.isArchived ? <span className="status-badge status-declined">Archived</span> : prize.isPublished ? <span className="status-badge status-delivered">In the shop</span> : <span className="status-badge status-requested">Draft</span>}
        <div className="toolbar-end">
          {prize.isPublished && !prize.isArchived ? (
            <Link href={`/prizes/${prize.id}`} className="button ghost">
              View in shop
            </Link>
          ) : null}
          <ActionForm action={duplicatePrizeAction} submitLabel="Duplicate" variant="secondary" className="inline-action">
            <input type="hidden" name="id" value={prize.id} />
          </ActionForm>
          <ActionForm action={setPrizeFlagsAction} submitLabel={prize.isArchived ? "Restore" : "Archive"} variant="secondary" className="inline-action">
            <input type="hidden" name="id" value={prize.id} />
            <input type="hidden" name="change" value={prize.isArchived ? "unarchive" : "archive"} />
          </ActionForm>
        </div>
      </div>

      {prize.images.length > 0 ? (
        <section className="card">
          <h2>Current photos</h2>
          <ul className="photo-list">
            {prize.images.map((img) => (
              <li key={img.id}>
                <PrizeImage src={urls.get(img.id)} alt={img.alt} type={prize.type} className="photo-thumb" />
                <span className="muted small">{img.storagePath ? "Uploaded" : "Link"}</span>
                <ActionForm action={removePrizeImageAction} submitLabel="Remove" variant="secondary" className="inline-action">
                  <input type="hidden" name="imageId" value={img.id} />
                  <input type="hidden" name="prizeId" value={prize.id} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {catalog ? <CatalogCard catalog={catalog} mode="edit" prize={prize} timeZone={appTimezone()} /> : null}

      <section className="card">
        <ActionForm action={savePrizeAction} submitLabel="Save changes" className="prize-form">
          <PrizeFields
            type={prize.type}
            prize={prize}
            dollarsPerPoint={settings.dollarsPerPoint}
            products={catalog?.state === "ok" ? catalog.products : undefined}
          />
        </ActionForm>
      </section>
    </main>
  );
}
