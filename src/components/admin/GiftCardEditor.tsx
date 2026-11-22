"use client";

/**
 * The gift card parts of the prize editor, sharing one "which gift card" choice:
 *
 * - GiftCardChooser: one line, "[logo] Gift card: 1800Flowers US ($10–$100) · Change"; Change
 *   opens the list in place, and choosing one closes it again. A new gift card starts with the
 *   list open, and choosing fills in the empty details (name, brand, description, image). The
 *   choice is sent with the form as `catalogProduct`, new and edit alike, so Save changes always
 *   saves the card shown.
 * - GiftCardAmounts: Any amount (lowest / highest, optional, the card's own limits as the
 *   placeholder) or Fixed amounts (the table), switched without a reload. Only the chosen mode's
 *   fields show; the other's keep their values and the server ignores them (any amount keeps the
 *   saved amounts as they are).
 */
import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/app/admin/actions";
import { CatalogPicker } from "@/components/admin/CatalogPicker";
import { ProductLogo } from "@/components/admin/ProductLogo";
import { amountAllowed, fillRange, prizeDefaults, rangeText, type CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { amountLabel } from "@/lib/points/amounts";
import { formatDenomination } from "@/lib/points/catalogue";
import { DENOMINATION_ROWS, parseDollars, suggestedPoints } from "@/lib/points/prize-form";

interface GiftCardState {
  /** The gift card list (null: it isn't available; see `note`). */
  products: readonly CatalogProduct[] | null;
  chosenId: string | null;
  setChosenId: (id: string | null) => void;
}

const GiftCardContext = createContext<GiftCardState | null>(null);

function useGiftCard(): GiftCardState {
  const state = useContext(GiftCardContext);
  if (!state) throw new Error("GiftCardChooser and GiftCardAmounts go inside GiftCardProvider");
  return state;
}

/** Holds the chosen gift card for the chooser and the amounts. */
export function GiftCardProvider({
  products,
  initialId,
  children,
}: {
  products: readonly CatalogProduct[] | null;
  /** The saved card (savedGiftCardProduct()), or null. */
  initialId: string | null;
  children?: React.ReactNode;
}) {
  const [chosenId, setChosenId] = useState(initialId);
  return <GiftCardContext.Provider value={{ products, chosenId, setChosenId }}>{children}</GiftCardContext.Provider>;
}

const LIST_ID = "gift-card-list";
export const REFRESH_FAILED_TEXT = "Couldn't refresh the list. Try again later.";

export function GiftCardChooser({
  mode,
  note,
  mixed = false,
  refresh,
}: {
  mode: "new" | "edit";
  /** Why the list isn't available (off, or couldn't load), in plain words. */
  note?: string | null;
  /** A saved card with a different gift card on some amounts (and none chosen for all). */
  mixed?: boolean;
  /** Reload the list now ("Refresh"). */
  refresh?: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
}) {
  const { products, chosenId, setChosenId } = useGiftCard();
  const [open, setOpen] = useState(mode === "new" && !chosenId && Boolean(products));
  const [refreshed, setRefreshed] = useState<ActionResult>(null);
  const [refreshing, startRefresh] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  /** Where focus goes after the next render (only after a click, never on page load). */
  const focusNext = useRef<"search" | "toggle" | null>(null);
  /** What we last filled into each field, so we never overwrite something the admin typed. */
  const filled = useRef<Record<string, string>>({});

  useEffect(() => {
    if (focusNext.current === "search") search.current?.focus();
    if (focusNext.current === "toggle") toggle.current?.focus();
    focusNext.current = null;
  }, [open]);

  const chosen = products?.find((p) => p.id === chosenId) ?? null;

  function fillDetails(product: CatalogProduct) {
    const form = root.current?.closest("form");
    if (!form) return;
    for (const [name, value] of Object.entries(prizeDefaults(product))) {
      const field = form.elements.namedItem(name);
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) continue;
      if (field.value.trim() === "" || field.value === filled.current[name]) {
        field.value = value;
        filled.current[name] = value;
      }
    }
  }

  function choose(product: CatalogProduct) {
    setChosenId(product.id);
    // A new gift card starts from the card's details; an existing one keeps its own.
    if (mode === "new") fillDetails(product);
    focusNext.current = "toggle";
    setOpen(false);
  }

  function setOpenFromClick(next: boolean) {
    focusNext.current = next ? "search" : "toggle";
    setOpen(next);
  }

  let line: React.ReactNode;
  if (chosen) {
    line = (
      <>
        <ProductLogo product={chosen} /> Gift card: <strong>{chosen.name}</strong> ({rangeText(chosen.bands)})
      </>
    );
  } else if (chosenId && products) {
    line = <>Gift card: <strong>not in the list anymore</strong></>;
  } else if (chosenId) {
    line = <>Gift card: <strong>chosen</strong></>;
  } else if (mixed) {
    line = <>Gift card: <strong>a different one for some amounts</strong></>;
  } else {
    line = <>Gift card: <strong>none chosen yet</strong></>;
  }

  return (
    <div className="gift-card-chooser full" ref={root}>
      {/* The chosen card goes with the form, new and edit alike (Save changes saves it). */}
      {chosenId ? <input type="hidden" name="catalogProduct" value={chosenId} /> : null}
      <p className="gift-card-line">
        <span>{line}</span>{" "}
        {products ? (
          <span className="gift-card-action">
            {"· "}
            <button
              ref={toggle}
              type="button"
              className="link-button"
              aria-expanded={open}
              aria-controls={LIST_ID}
              onClick={() => setOpenFromClick(!open)}
            >
              {open ? "Close" : chosenId || mixed ? "Change" : "Choose"}
            </button>
          </span>
        ) : null}
      </p>
      {note ? <p className="muted small">{note}</p> : null}
      {products ? (
        <div id={LIST_ID} hidden={!open} className="gift-card-list">
          {open ? <CatalogPicker products={products} selectedId={chosenId} onChoose={choose} searchRef={search} /> : null}
          {open && refresh ? (
            <p className="small">
              <button
                type="button"
                className="link-button"
                disabled={refreshing}
                onClick={() =>
                  startRefresh(async () => {
                    try {
                      setRefreshed(await refresh(null, new FormData()));
                    } catch {
                      setRefreshed({ ok: false, message: REFRESH_FAILED_TEXT });
                    }
                  })
                }
              >
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
              {refreshed ? (
                <span className={refreshed.ok ? "result ok" : "result error"} role="status">
                  {" "}
                  {/* A failure's own message names the vendor; Settings has the details. */}
                  {refreshed.ok ? refreshed.message : REFRESH_FAILED_TEXT}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type Row = { id: string | null; amount: string; points: string };

/** Dollars for an input ("10", "12.50"). */
const dollars = (cents: number) => amountLabel(cents).slice(1);

export function GiftCardAmounts({
  initialMode,
  minCents,
  maxCents,
  denominations,
  dollarsPerPoint,
}: {
  initialMode: "any" | "fixed";
  minCents: number | null;
  maxCents: number | null;
  denominations: readonly { id: string; valueCents: number; pointCost: number }[];
  dollarsPerPoint: number;
}) {
  const { products, chosenId } = useGiftCard();
  const chosen = products?.find((p) => p.id === chosenId) ?? null;
  const [mode, setMode] = useState(initialMode);
  const [rows, setRows] = useState<Row[]>(() =>
    Array.from({ length: DENOMINATION_ROWS }, (_, i) => {
      const d = denominations[i];
      return d ? { id: d.id, amount: formatDenomination(d.valueCents).slice(1), points: String(d.pointCost) } : { id: null, amount: "", points: "" };
    }),
  );
  // The card's own limits, as the placeholder for an empty end (the server fills it the same way).
  const limits = chosen ? fillRange(chosen, null, null) : null;
  const setRow = (i: number, change: Partial<Row>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...change } : r)));

  return (
    <>
      <fieldset className="mode-toggle">
        <legend>Amounts</legend>
        <label className="mode-option">
          <input type="radio" name="amountMode" value="any" checked={mode === "any"} onChange={() => setMode("any")} />
          <span>
            <strong>Any amount</strong>
            <span className="muted small">They type it.</span>
          </span>
        </label>
        <label className="mode-option">
          <input type="radio" name="amountMode" value="fixed" checked={mode === "fixed"} onChange={() => setMode("fixed")} />
          <span>
            <strong>Fixed amounts</strong>
            <span className="muted small">You list them.</span>
          </span>
        </label>
      </fieldset>

      <div className="form-grid amount-range" hidden={mode !== "any"}>
        <label className="field">
          <span>Lowest ($)</span>
          {/* Keyed by the saved value, so the range Save filled in shows after the page refreshes. */}
          <input key={`min-${minCents}`} name="amountMin" inputMode="decimal" defaultValue={minCents ? dollars(minCents) : ""} placeholder={limits ? dollars(limits.minCents) : ""} />
        </label>
        <label className="field">
          <span>Highest ($)</span>
          <input key={`max-${maxCents}`} name="amountMax" inputMode="decimal" defaultValue={maxCents ? dollars(maxCents) : ""} placeholder={limits ? dollars(limits.maxCents) : ""} />
        </label>
      </div>

      <table className="rows-table" hidden={mode !== "fixed"}>
        <thead>
          <tr>
            <th>Amount ($)</th>
            <th>Points</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const cents = parseDollars(row.amount);
            const suggestion = cents !== null ? suggestedPoints(cents, dollarsPerPoint) : i === 0 ? suggestedPoints(1000, dollarsPerPoint) : null;
            const unsold = chosen && cents !== null && !amountAllowed(chosen, cents);
            return (
              <tr key={i}>
                <td>
                  {row.id ? <input type="hidden" name={`denom.${i}.id`} value={row.id} /> : null}
                  <input
                    name={`denom.${i}.amount`}
                    inputMode="decimal"
                    value={row.amount}
                    onChange={(e) => setRow(i, { amount: e.target.value })}
                    placeholder={i === 0 ? "10" : ""}
                    aria-label={`Amount ${i + 1}`}
                    aria-describedby={unsold ? `denom-${i}-unsold` : undefined}
                  />
                  {unsold ? (
                    <span id={`denom-${i}-unsold`} className="result error small">
                      Not sold by this card
                    </span>
                  ) : null}
                </td>
                <td>
                  <input
                    name={`denom.${i}.points`}
                    inputMode="numeric"
                    value={row.points}
                    onChange={(e) => setRow(i, { points: e.target.value })}
                    placeholder={suggestion ? String(suggestion) : ""}
                    aria-label={`Points for amount ${i + 1}`}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
