"use client";

import { useMemo, useState, type Ref } from "react";
import { ProductLogo } from "@/components/admin/ProductLogo";
import { catalogGroups, filterCatalog, rangeText, type CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";

const PAGE = 12;

/**
 * The gift card list: search, a category filter, logos and the amounts each card sells, and a
 * Choose button per card. What choosing does is up to the caller (GiftCardChooser). The products
 * come from the server's cached catalog; the API key never does.
 */
export function CatalogPicker({
  products,
  selectedId = null,
  onChoose,
  searchRef,
}: {
  /** Gift cards only. */
  products: readonly CatalogProduct[];
  /** The card chosen now (its button says "Chosen"). */
  selectedId?: string | null;
  onChoose: (product: CatalogProduct) => void;
  /** The search box (focused when the list opens). */
  searchRef?: Ref<HTMLInputElement>;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [shown, setShown] = useState(PAGE);

  const groups = useMemo(() => catalogGroups(products), [products]);
  const matches = useMemo(() => filterCatalog(products, { query, group }), [products, query, group]);
  const visible = matches.slice(0, shown);

  return (
    <div className="catalog-picker">
      <div className="catalog-tools">
        <label className="field">
          <span>Search gift cards</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder="e.g. coffee"
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(PAGE);
            }}
            // Enter searches (it already does as you type); it must not submit the prize form.
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
        </label>
        <label className="field">
          <span>Category</span>
          <select
            value={group}
            onChange={(e) => {
              setGroup(e.target.value);
              setShown(PAGE);
            }}
          >
            <option value="all">All gift cards ({products.length})</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label} ({g.count})
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="muted small" aria-live="polite">
        {matches.length === 0
          ? "No gift cards match. Try another word or category."
          : `${matches.length.toLocaleString("en-US")} gift card${matches.length === 1 ? "" : "s"}${matches.length > visible.length ? `, showing ${visible.length}` : ""}.`}
      </p>

      <ul className="catalog-grid">
        {visible.map((p) => {
          const isSelected = p.id === selectedId;
          return (
            <li key={p.id} className={isSelected ? "catalog-item selected" : "catalog-item"}>
              <ProductLogo product={p} large />
              <div className="catalog-item-body">
                <strong>{p.name}</strong>
                {p.blurb ? <span className="muted small catalog-blurb">{p.blurb}</span> : null}
                <span className="small">{rangeText(p.bands)}</span>
              </div>
              <button type="button" className={isSelected ? "button primary small" : "button secondary small"} aria-pressed={isSelected} onClick={() => onChoose(p)}>
                {isSelected ? "Chosen" : "Choose"}
                <span className="visually-hidden"> {p.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {matches.length > visible.length ? (
        <p className="show-more">
          <button type="button" className="button small" onClick={() => setShown((n) => n + PAGE)}>
            Show more gift cards
          </button>
        </p>
      ) : null}
    </div>
  );
}
