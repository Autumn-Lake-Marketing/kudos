import type { CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";

/** A gift card's logo from the Tremendous catalogue (decorative: its name is always next to it). */
export function ProductLogo({ product, large = false }: { product: Pick<CatalogProduct, "logoUrl">; large?: boolean }) {
  const className = large ? "catalog-logo large" : "catalog-logo";
  if (!product.logoUrl) {
    return (
      <span className={`${className} placeholder`} aria-hidden="true">
        🎁
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- Tremendous serves logos from its own image hosts.
  return <img className={className} src={product.logoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />;
}
