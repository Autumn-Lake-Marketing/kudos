import { refreshTremendousCatalogAction, setPrizeProductAction } from "@/app/admin/points-actions";
import { ActionForm } from "@/components/ActionForm";
import { CatalogPicker } from "@/components/admin/CatalogPicker";
import type { Prize } from "@/lib/domain/types";
import type { CatalogResult } from "@/lib/fulfillment/tremendous/catalog";
import { isGiftCardProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { timeAgo } from "@/lib/format";

/**
 * "Choose from catalog" on the gift card prize pages: the Tremendous gift cards to pick from, or
 * why there aren't any (Tremendous off, not set up, or unreachable). Hand-typed product IDs stay
 * available under "Advanced" in the form either way.
 */
export function CatalogCard({
  catalog,
  mode,
  prize,
  formId,
  timeZone,
}: {
  catalog: CatalogResult;
  mode: "new" | "edit";
  prize?: Prize;
  /** The new-prize form the picker fills in. */
  formId?: string;
  timeZone: string;
}) {
  const amounts = (prize?.denominations ?? []).filter((d) => d.isActive);
  const linked = new Set(amounts.map((d) => d.tremendousProductId));
  // One product on every amount: the picker shows it as the current one.
  // An any-amount gift card has one product for every amount.
  const anyAmount = prize?.amountMode === "any";
  const chosenId = anyAmount ? (prize?.tremendousProductId ?? null) : amounts.length > 0 && linked.size === 1 ? [...linked][0]! : null;
  const range = anyAmount && prize?.amountMinCents && prize.amountMaxCents ? { minCents: prize.amountMinCents, maxCents: prize.amountMaxCents } : null;
  const canRefresh = catalog.state === "ok" || catalog.state === "error";

  return (
    <section className="card catalog-card" aria-labelledby="catalog-title">
      <div className="toolbar">
        <h2 id="catalog-title">Choose from catalog</h2>
        {canRefresh ? (
          <div className="toolbar-end">
            <ActionForm action={refreshTremendousCatalogAction} submitLabel="Refresh catalog" variant="secondary" className="inline-action" />
          </div>
        ) : null}
      </div>
      {catalog.state === "ok" ? (
        <>
          <p className="muted small">
            Gift cards Tremendous sells in US dollars, with the amounts each one allows.{" "}
            {mode === "new" ? "Pick one first: it fills in the form below." : "Pick one to link it to this gift card's amounts."} Updated{" "}
            {timeAgo(catalog.fetchedAt, new Date(), timeZone)}.
          </p>
          {catalog.warning ? <div className="notice warn">{catalog.warning}</div> : null}
          <CatalogPicker
            products={catalog.products.filter(isGiftCardProduct)}
            mode={mode}
            formId={formId}
            prizeId={prize?.id}
            chosenId={chosenId}
            amounts={anyAmount ? [] : amounts.map((d) => ({ id: d.id, valueCents: d.valueCents }))}
            range={range}
            apply={mode === "edit" ? setPrizeProductAction : undefined}
          />
        </>
      ) : (
        <div className={catalog.state === "off" ? "notice" : "notice warn"} role="status">
          {catalog.message}
        </div>
      )}
    </section>
  );
}
