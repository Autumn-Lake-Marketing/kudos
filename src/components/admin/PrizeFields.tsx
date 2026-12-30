import Link from "next/link";
import type { ActionResult } from "@/app/admin/actions";
import { GiftCardAmounts, GiftCardChooser, GiftCardProvider } from "@/components/admin/GiftCardEditor";
import type { Prize, PrizeType } from "@/lib/domain/types";
import type { CatalogResult } from "@/lib/fulfillment/tremendous/catalog";
import { isGiftCardProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { MAX_QUESTIONS } from "@/lib/points/amounts";
import { CATEGORY_LABELS, categoryForType, CUSTOM_CATEGORIES } from "@/lib/points/catalogue";
import { PhotoFileInput } from "@/components/admin/PhotoFileInput";
import { ProductTypeSelect } from "@/components/admin/ProductTypeSelect";
import { savedGiftCardProduct, variantRowCount } from "@/lib/points/prize-form";
import { MAX_IMAGES_PER_PRIZE, PHOTO_HINT_TEXT } from "@/lib/points/prize-photos";
import { takesProductType } from "@/lib/points/product-types";

export const WIZARD_STEPS = ["Type", "Details", "Photos", "Cost & options", "Publish"] as const;

/** The numbered steps of the add-prize flow, shown above the form. */
export function WizardSteps({ current }: { current: number }) {
  return (
    <ol className="wizard-steps" aria-label="Steps">
      {WIZARD_STEPS.map((label, i) => (
        <li key={label} className={i < current ? "done" : i === current ? "current" : ""} aria-current={i === current ? "step" : undefined}>
          <span>{i + 1}</span> {label}
        </li>
      ))}
    </ol>
  );
}

/** Why the gift card list isn't there, in plain words (the details are on Settings). */
export const GIFT_CARD_LIST_OFF_TEXT = "Gift cards are bought by hand for now. Turn on the gift card list in Settings to choose one.";
export const GIFT_CARD_LIST_ERROR_TEXT = "Couldn't load the gift card list right now. Saving keeps the card this one has.";
export const GIFT_CARD_LIST_STALE_TEXT = "The gift card list may be out of date.";

/**
 * Every field of the add / edit prize form, by section. Rows left empty are ignored. Gift cards:
 * `catalog` is the gift card list (loaded on the server; nothing is fetched when it's off), and
 * the chosen card is sent with the form in new and edit mode alike (GiftCardEditor).
 */
export function PrizeFields({
  type,
  prize,
  dollarsPerPoint,
  catalog = null,
  refreshCatalog,
}: {
  type: PrizeType;
  prize?: Prize;
  dollarsPerPoint: number;
  catalog?: CatalogResult | null;
  refreshCatalog?: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
}) {
  const fields = <Fields type={type} prize={prize} dollarsPerPoint={dollarsPerPoint} catalog={catalog} refreshCatalog={refreshCatalog} />;
  if (type !== "gift_card") return fields;
  const products = catalog?.state === "ok" ? catalog.products.filter(isGiftCardProduct) : null;
  return (
    <GiftCardProvider products={products} initialId={savedGiftCardProduct(prize)}>
      {fields}
    </GiftCardProvider>
  );
}

function Fields({
  type,
  prize,
  dollarsPerPoint,
  catalog,
  refreshCatalog,
}: {
  type: PrizeType;
  prize?: Prize;
  dollarsPerPoint: number;
  catalog: CatalogResult | null;
  refreshCatalog?: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
}) {
  const denominations = (prize?.denominations ?? []).filter((d) => d.isActive);
  const variants = (prize?.variants ?? []).filter((v) => v.isActive);
  // A legacy card with a different product on some amounts, and none for all of them.
  const mixed = Boolean(prize && !savedGiftCardProduct(prize) && denominations.some((d) => d.tremendousProductId));
  const listNote =
    catalog === null || (catalog.state === "ok" && !catalog.warning)
      ? null
      : catalog.state === "off"
        ? GIFT_CARD_LIST_OFF_TEXT
        : catalog.state === "ok"
          ? GIFT_CARD_LIST_STALE_TEXT
          : GIFT_CARD_LIST_ERROR_TEXT;
  const canRefresh = catalog?.state === "ok" || catalog?.state === "error";
  return (
    <>
      <input type="hidden" name="type" value={type} />
      {prize ? <input type="hidden" name="id" value={prize.id} /> : null}

      <fieldset className="wizard-section">
        <legend>
          <span className="step-number">2</span> Details
        </legend>
        <div className="form-grid">
          {type === "gift_card" ? (
            <GiftCardChooser mode={prize ? "edit" : "new"} note={listNote} mixed={mixed} refresh={canRefresh ? refreshCatalog : undefined} />
          ) : null}
          <label className="field full">
            <span>Name</span>
            <input name="name" required maxLength={120} defaultValue={prize?.name ?? ""} placeholder={NAME_PLACEHOLDER[type]} />
          </label>
          {type === "gift_card" || type === "donation" ? (
            <label className="field full">
              <span>{type === "gift_card" ? "Brand" : "Charity"}</span>
              <input name="brand" required maxLength={120} defaultValue={prize?.brand ?? ""} placeholder={type === "gift_card" ? "e.g. a local coffee shop" : "e.g. a local food bank"} />
            </label>
          ) : type === "premium_gift" ? (
            <label className="field full">
              <span>Brand (optional)</span>
              <input name="brand" maxLength={120} defaultValue={prize?.brand ?? ""} placeholder="The maker, shown above the name" />
            </label>
          ) : null}
          {type === "custom" ? (
            <label className="field">
              <span>Shop category</span>
              <select name="category" defaultValue={prize?.category ?? "experiences"}>
                {CUSTOM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="muted small full">
              Shop category: <strong>{CATEGORY_LABELS[categoryForType(type)]}</strong>
              {type === "premium_gift" ? <> · buying details, price checks and sales are on <Link href="/admin/rewards/gift-shelf">Gift shelf</Link></> : null}
            </p>
          )}
          {takesProductType(type) ? (
            <>
              <input type="hidden" name="productTypeShown" value="1" />
              <ProductTypeSelect type={type} value={prize?.productType} />
            </>
          ) : null}
          <label className="field full">
            <span>Description</span>
            <textarea name="description" rows={3} maxLength={2000} defaultValue={prize?.description ?? ""} placeholder="What do they get, and how does it work?" />
          </label>
        </div>
      </fieldset>

      <fieldset className="wizard-section">
        <legend>
          <span className="step-number">3</span> Photos
        </legend>
        <p className="muted small">{PHOTO_HINT_TEXT}</p>
        <div className="form-grid">
          {prize ? (
            <p className="muted small full">Add, reorder or remove photos under Photos at the top of this page.</p>
          ) : (
            <label className="field full">
              <span>Upload photos</span>
              <PhotoFileInput room={MAX_IMAGES_PER_PRIZE} />
            </label>
          )}
          <label className="field">
            <span>Or an image link</span>
            <input name="imageUrl" type="url" placeholder="https://…" />
          </label>
          <label className="field">
            <span>Photo description</span>
            <input name="imageAlt" maxLength={200} placeholder="e.g. Navy T-shirt, front" />
          </label>
        </div>
      </fieldset>

      <fieldset className="wizard-section">
        <legend>
          <span className="step-number">4</span> Cost &amp; options
        </legend>
        {type === "gift_card" ? (
          <GiftCardAmounts
            // New gift cards default to any amount (it needs a card from the list, so fixed when the
            // list is off); existing ones keep what they have.
            initialMode={prize ? (prize.amountMode ?? "fixed") : catalog?.state === "ok" ? "any" : "fixed"}
            minCents={prize?.amountMinCents ?? null}
            maxCents={prize?.amountMaxCents ?? null}
            denominations={denominations}
            dollarsPerPoint={dollarsPerPoint}
          />
        ) : (
          <div className="form-grid">
            {type === "premium_gift" && prize ? (
              // A premium gift's points change only on the Gift shelf (the suggestion, or a reason) or by a price review.
              <p className="field">
                <span>Point cost</span>
                <strong>{(prize.pointCost ?? 0).toLocaleString("en-US")} points</strong>
                <input type="hidden" name="pointCost" value={prize.pointCost ?? ""} />
                <span className="muted small">
                  Change it on <Link href={`/admin/rewards/gift-shelf/${prize.id}`}>Gift shelf</Link>.
                </span>
              </p>
            ) : (
              <label className="field">
                <span>Point cost{type === "apparel" ? " (every size and color)" : ""}</span>
                <input name="pointCost" required inputMode="numeric" pattern="[0-9]*" defaultValue={prize?.pointCost ?? ""} placeholder="e.g. 250" />
              </label>
            )}
            {type === "custom" ? (
              <label className="field">
                <span>Stock (empty = unlimited)</span>
                <input name="stock" inputMode="numeric" pattern="[0-9]*" defaultValue={prize?.stock ?? ""} />
                {prize ? <input type="hidden" name="stockWas" value={prize.stock === null ? "unlimited" : String(prize.stock)} /> : null}
              </label>
            ) : null}
          </div>
        )}
        {type === "custom" || type === "premium_gift" ? (
          <>
            <p className="small">
              <strong>Questions</strong> (optional, up to {MAX_QUESTIONS}). Commas make a pick list.
            </p>
            <table className="rows-table">
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Choices</th>
                  <th>Required</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: MAX_QUESTIONS }, (_, i) => {
                  const q = prize?.questions?.[i];
                  return (
                    <tr key={i}>
                      <td>
                        <input name={`question.${i}.label`} maxLength={60} defaultValue={q?.label ?? ""} placeholder={i === 0 ? "Size" : ""} aria-label={`Question ${i + 1}`} />
                      </td>
                      <td>
                        <input name={`question.${i}.choices`} defaultValue={q?.choices.join(", ") ?? ""} placeholder={i === 0 ? "S, M, L, XL" : ""} aria-label={`Choices for question ${i + 1}`} />
                      </td>
                      <td>
                        <input type="checkbox" name={`question.${i}.required`} defaultChecked={q?.required ?? false} aria-label={`Question ${i + 1} is required`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        ) : null}
        {type === "apparel" ? (
          <>
            <div className="quick-fill">
              <p className="small">
                <strong>Quick fill:</strong> every size and color at once.
              </p>
              <div className="form-grid three">
                <label className="field">
                  <span>Sizes</span>
                  <input name="quickSizes" placeholder="S, M, L, XL" />
                </label>
                <label className="field">
                  <span>Colors</span>
                  <input name="quickColors" placeholder="Navy, Heather grey" />
                </label>
                <label className="field">
                  <span>Stock each</span>
                  <input name="quickStock" inputMode="numeric" placeholder="5" />
                </label>
              </div>
            </div>
            <table className="rows-table">
              <thead>
                <tr>
                  <th>Size</th>
                  <th>Color</th>
                  <th>Stock</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: variantRowCount(variants.length) }, (_, i) => {
                  const v = variants[i];
                  return (
                    <tr key={i}>
                      <td>
                        {v ? (
                          <>
                            <input type="hidden" name={`variant.${i}.id`} value={v.id} />
                            <input type="hidden" name={`variant.${i}.stockWas`} value={v.stock} />
                          </>
                        ) : null}
                        <input name={`variant.${i}.size`} maxLength={40} defaultValue={v?.size ?? ""} aria-label={`Size ${i + 1}`} />
                      </td>
                      <td>
                        <input name={`variant.${i}.color`} maxLength={40} defaultValue={v?.color ?? ""} aria-label={`Color ${i + 1}`} />
                      </td>
                      <td>
                        <input name={`variant.${i}.stock`} inputMode="numeric" defaultValue={v?.stock ?? ""} aria-label={`Stock ${i + 1}`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="muted small">Clear a row to retire it.</p>
          </>
        ) : null}
      </fieldset>

      <fieldset className="wizard-section">
        <legend>
          <span className="step-number">5</span> Publish
        </legend>
        <div className="form-grid">
          <label className="check full">
            <input type="checkbox" name="isPublished" defaultChecked={prize?.isPublished ?? true} /> Show in shop
          </label>
        </div>
      </fieldset>
    </>
  );
}

const NAME_PLACEHOLDER: Record<PrizeType, string> = {
  custom: "e.g. Extra PTO half-day",
  gift_card: "e.g. Coffee gift card",
  apparel: "e.g. Team hoodie",
  donation: "e.g. Donate to a local food bank",
  premium_gift: "e.g. Insulated travel tumbler",
};
