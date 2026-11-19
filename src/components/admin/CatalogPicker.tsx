"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { ActionForm } from "@/components/ActionForm";
import { ProductLogo } from "@/components/admin/ProductLogo";
import {
  amountProblem,
  rangeProblem,
  catalogGroups,
  filterCatalog,
  prizeDefaults,
  rangeText,
  type CatalogProduct,
} from "@/lib/fulfillment/tremendous/catalog-items";
import { formatDenomination } from "@/lib/points/catalogue";
import { DENOMINATION_ROWS, parseDollars } from "@/lib/points/prize-form";

const PAGE = 12;

type Amount = { id: string; valueCents: number };

/**
 * "Choose from catalog": search and filter the Tremendous gift cards, with logos and the amounts
 * each one sells. On a new prize, choosing one fills in the form (name, brand, description,
 * image) and links it to every amount when the prize is saved. On an existing prize, choosing
 * one opens "Use this gift card" for all amounts (or one). The products come from the server;
 * the API key never does.
 */
export function CatalogPicker({
  products,
  mode,
  chosenId = null,
  prizeId,
  amounts = [],
  range = null,
  apply,
  formId,
}: {
  /** Gift cards only, from the server's cached catalogue. */
  products: CatalogProduct[];
  mode: "new" | "edit";
  /** The product the prize uses now (edit). */
  chosenId?: string | null;
  prizeId?: string;
  /** The prize's amounts (edit). */
  amounts?: Amount[];
  /** An any-amount gift card's range (edit): the product must sell every amount in it. */
  range?: { minCents: number; maxCents: number } | null;
  /** Links the chosen product to the amounts (edit). */
  apply?: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  /** The new-prize form this fills in (new). */
  formId?: string;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const [selectedId, setSelectedId] = useState<string | null>(mode === "edit" ? null : chosenId);
  const [scope, setScope] = useState("all");
  const [typedAmounts, setTypedAmounts] = useState<number[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  /** What we last filled into each form field, so we never overwrite something the admin typed. */
  const filled = useRef<Record<string, string>>({});

  const groups = useMemo(() => catalogGroups(products), [products]);
  const matches = useMemo(() => filterCatalog(products, { query, group }), [products, query, group]);
  const selected = products.find((p) => p.id === selectedId) ?? null;
  const current = products.find((p) => p.id === chosenId) ?? null;

  // New prize: keep an eye on the amounts typed in the form, to warn about ones it can't sell.
  useEffect(() => {
    if (mode !== "new" || !formId) return;
    const form = document.getElementById(formId);
    if (!(form instanceof HTMLFormElement)) return;
    const read = () => {
      const values: number[] = [];
      for (let i = 0; i < DENOMINATION_ROWS; i++) {
        const input = form.elements.namedItem(`denom.${i}.amount`);
        const cents = input instanceof HTMLInputElement ? parseDollars(input.value) : null;
        if (cents !== null) values.push(cents);
      }
      setTypedAmounts(values);
    };
    read();
    form.addEventListener("input", read);
    return () => form.removeEventListener("input", read);
  }, [mode, formId]);

  function fill(form: HTMLFormElement, name: string, value: string) {
    const field = form.elements.namedItem(name);
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
    if (field.value.trim() === "" || field.value === filled.current[name]) {
      field.value = value;
      filled.current[name] = value;
    }
  }

  function choose(product: CatalogProduct) {
    setSelectedId(product.id);
    if (mode === "new" && formId) {
      const form = document.getElementById(formId);
      if (form instanceof HTMLFormElement) for (const [name, value] of Object.entries(prizeDefaults(product))) fill(form, name, value);
    }
    // Bring the summary (and, on an existing prize, the "Use this gift card" button) into view.
    requestAnimationFrame(() => {
      panel.current?.scrollIntoView({ block: "nearest" });
      panel.current?.focus({ preventScroll: true });
    });
  }

  const inScope = mode === "edit" ? amounts.filter((a) => scope === "all" || a.id === scope).map((a) => a.valueCents) : typedAmounts;
  const warning = selected ? (range ? rangeProblem(selected, range.minCents, range.maxCents) : amountProblem(selected, inScope)) : null;
  const visible = matches.slice(0, shown);

  return (
    <div className="catalog-picker">
      {/* Sent with the new-prize form (it's outside it): every amount gets this product. */}
      {mode === "new" && selected ? <input type="hidden" name="catalogProduct" form={formId} value={selected.id} /> : null}

      {mode === "edit" && current ? (
        <p className="catalog-current">
          <ProductLogo product={current} /> Every amount uses <strong>{current.name}</strong> ({rangeText(current.bands)}).
        </p>
      ) : null}

      <div className="catalog-tools">
        <label className="field">
          <span>Search gift cards</span>
          <input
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

      <div className="catalog-panel" ref={panel} tabIndex={-1} aria-live="polite">
        {selected ? (
          <div className="catalog-chosen">
            <p>
              <ProductLogo product={selected} /> <strong>{selected.name}</strong> · sells {rangeText(selected.bands)}
              {mode === "new" ? (
                <>
                  {" "}
                  <button type="button" className="button ghost small" onClick={() => setSelectedId(null)}>
                    Clear
                  </button>
                </>
              ) : null}
            </p>
            {mode === "new" ? (
              <p className="muted small">Filled in the name, brand, description and image where they were empty. Every amount below will use this gift card.</p>
            ) : null}
            {warning ? <p className="notice warn small">{warning}</p> : null}
            {mode === "edit" && apply && prizeId ? (
              <ActionForm action={apply} submitLabel="Use this gift card" className="inline-form">
                <input type="hidden" name="prizeId" value={prizeId} />
                <input type="hidden" name="productId" value={selected.id} />
                {range ? null : (
                <label className="field">
                  <span>For</span>
                  <select name="scope" value={scope} onChange={(e) => setScope(e.target.value)}>
                    <option value="all">All amounts</option>
                    {amounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {formatDenomination(a.valueCents)} only
                      </option>
                    ))}
                  </select>
                </label>
                )}
              </ActionForm>
            ) : null}
          </div>
        ) : null}
        <p className="muted small">
          {matches.length === 0
            ? "No gift cards match. Try another word or category."
            : `${matches.length.toLocaleString("en-US")} gift card${matches.length === 1 ? "" : "s"}${matches.length > visible.length ? `, showing ${visible.length}` : ""}.`}
        </p>
      </div>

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
              <button type="button" className={isSelected ? "button primary small" : "button secondary small"} aria-pressed={isSelected} onClick={() => choose(p)}>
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
