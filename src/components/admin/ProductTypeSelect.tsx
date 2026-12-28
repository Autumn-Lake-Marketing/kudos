import type { PrizeType, ProductType } from "@/lib/domain/types";
import { PRODUCT_TYPE_LABELS, PRODUCT_TYPES } from "@/lib/points/product-types";

/** The kind of product, for the store's type filter: on the prize form and the Gift shelf's page. */
export function ProductTypeSelect({ type, value }: { type: PrizeType; value: ProductType | null | undefined }) {
  return (
    <label className="field">
      <span>Product type (the store&apos;s filter)</span>
      <select name="productType" defaultValue={value ?? ""}>
        {/* Sized clothing with none set is filed under Apparel (productTypeOf()). */}
        <option value="">{type === "apparel" ? "Not set (shown as Apparel)" : "Not set"}</option>
        {PRODUCT_TYPES.map((t) => (
          <option key={t} value={t}>
            {PRODUCT_TYPE_LABELS[t]}
          </option>
        ))}
      </select>
    </label>
  );
}
