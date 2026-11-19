import { ProductLogo } from "@/components/admin/ProductLogo";
import type { Prize, PrizeType } from "@/lib/domain/types";
import { amountAllowed, type CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { CATEGORIES, CATEGORY_LABELS, formatDenomination, TYPE_LABELS } from "@/lib/points/catalogue";
import { formatUsd } from "@/lib/points/math";
import { amountLabel, MAX_QUESTIONS, pointsForAmount } from "@/lib/points/amounts";
import { ALLOWED_IMAGE_TYPES, DENOMINATION_ROWS, MAX_IMAGES_PER_SAVE, suggestedPoints, variantRowCount } from "@/lib/points/prize-form";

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

/**
 * Every field of the add / edit prize form, by section. Rows left empty are ignored. `products`:
 * the Tremendous catalogue, when it loaded, so a gift card's amounts show their product by name.
 */
export function PrizeFields({
  type,
  prize,
  dollarsPerPoint,
  products,
}: {
  type: PrizeType;
  prize?: Prize;
  dollarsPerPoint: number;
  products?: readonly CatalogProduct[];
}) {
  const denominations = (prize?.denominations ?? []).filter((d) => d.isActive);
  const variants = (prize?.variants ?? []).filter((v) => v.isActive);
  const example = suggestedPoints(2500, dollarsPerPoint);
  return (
    <>
      <input type="hidden" name="type" value={type} />
      {prize ? <input type="hidden" name="id" value={prize.id} /> : null}

      <fieldset className="wizard-section">
        <legend>
          <span className="step-number">2</span> Details
        </legend>
        <div className="form-grid">
          <label className="field full">
            <span>Name</span>
            <input name="name" required maxLength={120} defaultValue={prize?.name ?? ""} placeholder={NAME_PLACEHOLDER[type]} />
          </label>
          {type === "gift_card" || type === "donation" ? (
            <label className="field full">
              <span>{type === "gift_card" ? "Brand" : "Charity"}</span>
              <input name="brand" required maxLength={120} defaultValue={prize?.brand ?? ""} placeholder={type === "gift_card" ? "e.g. a local coffee shop" : "e.g. a local food bank"} />
            </label>
          ) : null}
          {type === "custom" ? (
            <label className="field">
              <span>Shop category</span>
              <select name="category" defaultValue={prize?.category ?? "experiences"}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="muted small full">
              Shop category: <strong>{CATEGORY_LABELS[type === "gift_card" ? "gift_cards" : type === "apparel" ? "apparel" : "give_back"]}</strong>
            </p>
          )}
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
        <p className="muted small">
          Uploads go to Supabase Storage (PNG, JPEG, WebP or GIF, up to 2 MB each, {MAX_IMAGES_PER_SAVE} at a time).{" "}
          {type === "gift_card"
            ? "Picking a gift card from the catalog fills in its card image from Tremendous as the image link."
            : "Use your own photos or generic images, not other companies' logos."}
        </p>
        <div className="form-grid">
          <label className="field full">
            <span>Upload photos</span>
            <input type="file" name="images" multiple accept={Object.keys(ALLOWED_IMAGE_TYPES).join(",")} />
          </label>
          <label className="field">
            <span>…or an image link (optional)</span>
            <input name="imageUrl" type="url" placeholder="https://…" />
          </label>
          <label className="field">
            <span>Describe the photo (for screen readers)</span>
            <input name="imageAlt" maxLength={200} placeholder="e.g. Navy T-shirt, front" />
          </label>
        </div>
      </fieldset>

      <fieldset className="wizard-section">
        <legend>
          <span className="step-number">4</span> Cost &amp; options
        </legend>
        <p className="muted small">
          Budget rate: 1 point = {formatUsd(dollarsPerPoint)}
          {example ? `, so a $25 value is about ${example} points` : ""}. Change it in Settings.
        </p>
        {type === "gift_card" ? (
          <>
            {/* New gift cards default to any amount; existing ones keep what they have. */}
            <fieldset className="mode-toggle">
              <legend>Amounts</legend>
              <label className="mode-option">
                <input type="radio" name="amountMode" value="any" defaultChecked={(prize?.amountMode ?? (prize ? "fixed" : "any")) === "any"} />
                <span>
                  <strong>Any amount in a range</strong>
                  <span className="muted small">
                    They type the amount; it costs the amount ÷ the point value, rounded up to whole points
                    {pointsForAmount(2000, dollarsPerPoint) ? ` ($20 = ${pointsForAmount(2000, dollarsPerPoint)} points)` : ""}.
                  </span>
                </span>
              </label>
              <label className="mode-option">
                <input type="radio" name="amountMode" value="fixed" defaultChecked={(prize?.amountMode ?? (prize ? "fixed" : "any")) === "fixed"} />
                <span>
                  <strong>Fixed amounts</strong>
                  <span className="muted small">Only the amounts listed below, each with its own point cost.</span>
                </span>
              </label>
            </fieldset>
            <div className="form-grid three">
              <label className="field">
                <span>Smallest amount (USD)</span>
                <input name="amountMin" inputMode="decimal" defaultValue={prize?.amountMinCents ? amountLabel(prize.amountMinCents).slice(1) : ""} placeholder="the gift card's minimum" />
              </label>
              <label className="field">
                <span>Largest amount (USD)</span>
                <input name="amountMax" inputMode="decimal" defaultValue={prize?.amountMaxCents ? amountLabel(prize.amountMaxCents).slice(1) : ""} placeholder="the gift card's maximum" />
              </label>
              <label className="field">
                <span>Gift card (any amount)</span>
                {prize?.tremendousProductId ? <LinkedProduct id={prize.tremendousProductId} valueCents={prize.amountMinCents ?? 100} products={products} /> : <span className="muted small">Pick it from the catalog above</span>}
              </label>
            </div>
            <p className="muted small">
              Any amount: leave the range empty to use the gift card&apos;s own minimum and maximum from the catalog, or set a narrower one.
              Fixed amounts: list them below.
            </p>
            <table className="rows-table">
              <thead>
                <tr>
                  <th>Amount (USD)</th>
                  <th>Point cost</th>
                  {prize ? <th>Gift card</th> : null}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: DENOMINATION_ROWS }, (_, i) => {
                  const d = denominations[i];
                  return (
                    <tr key={i}>
                      <td>
                        {d ? <input type="hidden" name={`denom.${i}.id`} value={d.id} /> : null}
                        <input name={`denom.${i}.amount`} inputMode="decimal" defaultValue={d ? formatDenomination(d.valueCents).slice(1) : ""} placeholder={i === 0 ? "10" : ""} aria-label={`Amount ${i + 1}`} />
                      </td>
                      <td>
                        <input name={`denom.${i}.points`} inputMode="numeric" defaultValue={d?.pointCost ?? ""} placeholder={i === 0 ? String(suggestedPoints(1000, dollarsPerPoint) ?? "") : ""} aria-label={`Point cost ${i + 1}`} />
                      </td>
                      {prize ? <td>{d ? <LinkedProduct id={d.tremendousProductId} valueCents={d.valueCents} products={products} /> : null}</td> : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="muted small">
              With Tremendous on, every amount needs a gift card from the catalog (Choose from catalog, above); approving a request
              then buys it and sends the link. With Tremendous off, gift cards are bought by hand and this isn&apos;t used.
            </p>
            <details className="advanced">
              <summary>Advanced: type a Tremendous product ID</summary>
              <p className="muted small">
                Only if a gift card isn&apos;t in the catalog. A product ID typed here wins over the catalog pick for that amount;
                clear it to use the pick.
              </p>
              <label className="field">
                <span>Any amount</span>
                <input
                  name="anyProduct"
                  maxLength={20}
                  pattern="[A-Za-z0-9]{4,20}"
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={prize?.tremendousProductId ?? ""}
                  placeholder="e.g. ABCD1234"
                  aria-label="Tremendous product ID for any amount"
                />
              </label>
              <div className="advanced-ids">
                {Array.from({ length: DENOMINATION_ROWS }, (_, i) => {
                  const d = denominations[i];
                  return (
                    <label className="field" key={i}>
                      <span>{d ? `${formatDenomination(d.valueCents)} amount` : `Amount ${i + 1}`}</span>
                      <input
                        name={`denom.${i}.product`}
                        maxLength={20}
                        pattern="[A-Za-z0-9]{4,20}"
                        autoComplete="off"
                        spellCheck={false}
                        defaultValue={d?.tremendousProductId ?? ""}
                        placeholder="e.g. ABCD1234"
                        aria-label={`Tremendous product ID for amount ${i + 1}`}
                      />
                    </label>
                  );
                })}
              </div>
            </details>
          </>
        ) : (
          <div className="form-grid">
            <label className="field">
              <span>Point cost{type === "apparel" ? " (every size and color)" : ""}</span>
              <input name="pointCost" required inputMode="numeric" pattern="[0-9]*" defaultValue={prize?.pointCost ?? ""} placeholder="e.g. 250" />
            </label>
            {type === "custom" ? (
              <label className="field">
                <span>Stock (empty = unlimited)</span>
                <input name="stock" inputMode="numeric" pattern="[0-9]*" defaultValue={prize?.stock ?? ""} />
                {prize ? <input type="hidden" name="stockWas" value={prize.stock === null ? "unlimited" : String(prize.stock)} /> : null}
              </label>
            ) : null}
          </div>
        )}
        {type === "custom" ? (
          <>
            <p className="small">
              <strong>Questions when it&apos;s redeemed</strong> (optional, up to {MAX_QUESTIONS}): e.g. a size or a colour. List choices with
              commas for a pick list, or leave them empty for a short answer. Admins see the answers on the request.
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
                <strong>Quick fill:</strong> list sizes and colors to add every combination at once.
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
            <p className="muted small">Clear a row to retire that size and color; past orders keep it.</p>
          </>
        ) : null}
      </fieldset>

      <fieldset className="wizard-section">
        <legend>
          <span className="step-number">5</span> Publish
        </legend>
        <div className="form-grid">
          <label className="check full">
            <input type="checkbox" name="isPublished" defaultChecked={prize?.isPublished ?? true} /> Show it in the prize shop
          </label>
          <label className="field">
            <span>Order in the shop (lower first)</span>
            <input name="sortOrder" inputMode="numeric" defaultValue={prize?.sortOrder ?? 10} />
          </label>
        </div>
        <p className="muted small">Type: {TYPE_LABELS[type]}. A prize&apos;s type can&apos;t change later; duplicate it to start a new one.</p>
      </fieldset>
    </>
  );
}

const NAME_PLACEHOLDER: Record<PrizeType, string> = {
  custom: "e.g. Extra PTO half-day",
  gift_card: "e.g. Coffee gift card",
  apparel: "e.g. Team hoodie",
  donation: "e.g. Donate to a local food bank",
};

/** An amount's Tremendous product: logo and name from the catalogue, or the raw ID if it isn't loaded. */
function LinkedProduct({ id, valueCents, products }: { id: string | null; valueCents: number; products?: readonly CatalogProduct[] }) {
  if (!id) return <span className="muted small">Not linked</span>;
  const product = products?.find((p) => p.id === id);
  if (!product) {
    return (
      <span className="small">
        <code>{id}</code>
        {products ? <span className="muted"> (not in the catalog)</span> : null}
      </span>
    );
  }
  return (
    <span className="linked-product small">
      <ProductLogo product={product} /> {product.name}
      {amountAllowed(product, valueCents) ? null : <span className="result error"> Not sold at this amount</span>}
    </span>
  );
}
