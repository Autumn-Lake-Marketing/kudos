import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { PrizeFields } from "@/components/admin/PrizeFields";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import type { Prize } from "@/lib/domain/types";
import { providerFor } from "@/lib/fulfillment/registry";
import { formatDenomination, TYPE_LABELS } from "@/lib/points/catalogue";
import {
  duplicatePrizeAction,
  removePrizeImageAction,
  savePrizeAction,
  searchTremendousProductsAction,
  setPrizeFlagsAction,
} from "../../points-actions";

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
  const urls = await store.prizeImageUrls(prize.images);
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

      <section className="card">
        <ActionForm action={savePrizeAction} submitLabel="Save changes" className="prize-form">
          <PrizeFields type={prize.type} prize={prize} dollarsPerPoint={settings.dollarsPerPoint} />
        </ActionForm>
      </section>

      {prize.type === "gift_card" ? <TremendousProducts prize={prize} /> : null}
    </main>
  );
}

/** Tremendous product lookup for mapping this gift card's amounts (searches only when Tremendous is on). */
function TremendousProducts({ prize }: { prize: Prize }) {
  const on = providerFor({ type: "gift_card" }).id === "tremendous";
  const amounts = prize.denominations.filter((d) => d.isActive);
  return (
    <section className="card">
      <h2>Tremendous products</h2>
      <ul className="small">
        {amounts.map((d) => (
          <li key={d.id}>
            {formatDenomination(d.valueCents)}:{" "}
            {d.tremendousProductId ? (
              <code>{d.tremendousProductId}</code>
            ) : (
              <span className="muted">{on ? "not linked yet, so it can't be ordered through Tremendous" : "not linked"}</span>
            )}
          </li>
        ))}
      </ul>
      {on ? (
        <ActionForm action={searchTremendousProductsAction} submitLabel="Search Tremendous" className="inline-form">
          <input type="hidden" name="prizeId" value={prize.id} />
          <label className="field">
            <span>Product name or ID</span>
            <input name="query" required minLength={2} maxLength={80} placeholder="e.g. coffee" autoComplete="off" />
          </label>
        </ActionForm>
      ) : (
        <p className="muted small">
          Tremendous ordering is off (<code>KUDOS_TREMENDOUS_ENABLED</code> isn&apos;t <code>1</code>), so gift cards are bought by hand and
          these IDs aren&apos;t used. You can still save IDs ahead of time.
        </p>
      )}
    </section>
  );
}
