import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { BlockedGroupsCard } from "@/components/admin/BlockedGroupsCard";
import { SortablePrizeList } from "@/components/admin/SortablePrizeList";
import { PrizeImage } from "@/components/shop/PrizeImage";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import type { Prize } from "@/lib/domain/types";
import { giftCardGroupRows, isBlockedGroup } from "@/lib/points/blocked-groups";
import { CATEGORY_LABELS, minCost, prizeOptions, TYPE_LABELS } from "@/lib/points/catalogue";
import { duplicatePrizeAction, reorderPrizesAction, setPrizeFlagsAction, syncGiftCardsAction } from "../points-actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Prizes" };
/** "Sync all gift cards" runs here (it stops starting saves at 45 s; the next run carries on). */
export const maxDuration = 60;

function stockSummary(p: Prize): string {
  const options = prizeOptions(p);
  if (p.type === "apparel") {
    const total = options.reduce((n, o) => n + (o.stock ?? 0), 0);
    const out = options.filter((o) => o.stock === 0).length;
    return `${total} in stock${out ? ` · ${out} sold out` : ""}`;
  }
  if (options[0]?.kind === "amount") return `Any amount, ${options[0].label}`;
  if (p.type === "gift_card") return `${options.length} amount${options.length === 1 ? "" : "s"}`;
  return p.stock === null ? "Unlimited" : `${p.stock} left`;
}

function state(p: Prize, blocked: readonly string[]) {
  if (p.isArchived) return <span className="status-badge status-declined">Archived</span>;
  if (!p.isPublished) return <span className="status-badge status-requested">Draft</span>;
  // The catalog sync hides a gift card Tremendous can't sell now (its product is gone, or an
  // any-amount card it only sells in set amounts) and shows it when it can again.
  if (p.stockHidden && p.type === "gift_card" && isBlockedGroup(p.giftCardGroup, blocked)) return <span className="status-badge status-requested">Hidden: its group is blocked</span>;
  if (p.stockHidden && p.type === "gift_card") return <span className="status-badge status-requested">Hidden: Tremendous can&apos;t sell it now</span>;
  if (p.stockHidden) return <span className="status-badge status-requested">Hidden: stock</span>;
  return <span className="status-badge status-delivered">In the shop</span>;
}

export default async function AdminPrizesPage() {
  const user = await requireAdminPage("/admin/prizes");
  const store = await getUserStore();
  const [prizes, config, settings] = await Promise.all([store.listPrizes({ includeHidden: true }), store.getPointsConfig(), store.getSettings()]);
  const urls = await store.prizeImageUrls(prizes.flatMap((p) => p.images.slice(0, 1)));
  const active = prizes.filter((p) => !p.isArchived);
  const archived = prizes.filter((p) => p.isArchived);
  const giftCards = active.filter((p) => p.type === "gift_card");

  // A row's cells; archived rows are plain, the others get a drag handle (SortablePrizeList).
  const cells = (p: Prize) => (
    <>
      <PrizeImage src={urls.get(p.images[0]?.id ?? "")} alt="" type={p.type} className="thumb-image" />
      <div className="admin-prize-name">
        <Link href={`/admin/prizes/${p.id}`} prefetch={false}>
          <strong>{p.name}</strong>
        </Link>
        {p.isExample ? <span className="pill warn">Example</span> : null}
        {p.isFeatured && !p.isArchived ? <span className="pill featured">Featured</span> : null}
        <p className="muted small">
          {TYPE_LABELS[p.type]} · {CATEGORY_LABELS[p.category]} · {p.type === "gift_card" || p.type === "apparel" ? "from " : ""}
          {(minCost(p, config.dollarsPerPoint) ?? 0).toLocaleString("en-US")} pts · {stockSummary(p)}
        </p>
      </div>
      {state(p, settings.blockedGiftCardGroups)}
      <div className="row-actions">
        <Link href={`/admin/prizes/${p.id}`} prefetch={false} className="button ghost small">
          Edit
        </Link>
        <ActionForm action={duplicatePrizeAction} submitLabel="Duplicate" variant="secondary" className="inline-action">
          <input type="hidden" name="id" value={p.id} />
        </ActionForm>
        {!p.isArchived ? (
          <ActionForm action={setPrizeFlagsAction} submitLabel={p.isPublished ? "Unpublish" : "Publish"} variant="secondary" className="inline-action">
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="change" value={p.isPublished ? "unpublish" : "publish"} />
          </ActionForm>
        ) : null}
        {!p.isArchived ? (
          <ActionForm action={setPrizeFlagsAction} submitLabel={p.isFeatured ? "Unfeature" : "Feature"} variant="secondary" className="inline-action">
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="change" value={p.isFeatured ? "unfeature" : "feature"} />
          </ActionForm>
        ) : null}
        <ActionForm action={setPrizeFlagsAction} submitLabel={p.isArchived ? "Restore" : "Archive"} variant="secondary" className="inline-action">
          <input type="hidden" name="id" value={p.id} />
          <input type="hidden" name="change" value={p.isArchived ? "unarchive" : "archive"} />
        </ActionForm>
      </div>
    </>
  );
  const row = (p: Prize) => (
    <li key={p.id} className="admin-prize-row">
      {cells(p)}
    </li>
  );

  return (
    <main>
      <div className="toolbar">
        <h1>Prizes</h1>
        <div className="toolbar-end">
          <Link href="/prizes" className="button ghost">
            View the shop
          </Link>
          <Link href="/admin/prizes/new" className="button primary">
            + Add prize
          </Link>
        </div>
      </div>
      <p className="muted">
        Published prizes show in the shop. Archiving hides a prize but keeps its history (past requests still show it).
        Seeded <span className="pill warn">Example</span> prizes are there to edit or archive.{" "}
        <span className="pill featured">Featured</span> prizes show first on the store&apos;s Featured and new page (when they&apos;re in the shop).
      </p>
      {canManageGiving(user) ? (
        <section className="card">
          <h2>Gift card catalog</h2>
          <p className="muted">
            Adds every US gift card Tremendous offers to the shop at face value, except the blocked groups below ({giftCards.length.toLocaleString("en-US")} gift card
            {giftCards.length === 1 ? "" : "s"} now). Cards you unpublish or archive stay that way, and a card Tremendous stops offering is
            hidden until it&apos;s back. It also runs every day.
          </p>
          <ActionForm action={syncGiftCardsAction} submitLabel="Sync all gift cards" variant="secondary" />
        </section>
      ) : null}
      <BlockedGroupsCard rows={giftCardGroupRows(prizes, settings.blockedGiftCardGroups)} />
      <section className="card">
        <h2>Catalogue ({active.length})</h2>
        {active.length === 0 ? (
          <p className="muted empty">No prizes yet. Add your first one.</p>
        ) : (
          <SortablePrizeList prizes={active.map((p) => ({ id: p.id, name: p.name, content: cells(p) }))} save={reorderPrizesAction} />
        )}
      </section>
      {archived.length > 0 ? (
        <section className="card">
          <h2>Archived ({archived.length})</h2>
          <ul className="admin-prize-list">{archived.map(row)}</ul>
        </section>
      ) : null}
    </main>
  );
}
