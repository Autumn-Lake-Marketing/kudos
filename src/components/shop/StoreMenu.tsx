"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A row of pills or tiles that scrolls sideways inside itself on a phone: the chosen one is brought into
 * view, so a brand picked from the menu doesn't sit out of sight. `chosen` names it (it re-runs on change).
 */
export function StoreRow({ chosen, className, children }: { chosen: string; className: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const on = el?.querySelector<HTMLElement>("[aria-current=true]");
    if (!el || !on || el.scrollWidth <= el.clientWidth) return;
    const [box, item] = [el.getBoundingClientRect(), on.getBoundingClientRect()];
    // Room on the right for the fade that says there's more.
    if (item.left < box.left || item.right > box.right - 40) el.scrollLeft += item.left - box.left - (box.width - item.width) / 2;
  }, [chosen]);
  return (
    <div className={className} ref={row}>
      {children}
    </div>
  );
}

/**
 * A pill in the store's pill bar that opens a small panel under its row (More brands, Points range). A plain
 * <details>, so it opens without JavaScript; with it, Escape and a click elsewhere close it. `short` is
 * what a phone shows for `label`, so the pills beside it keep the room.
 */
export function StoreMenu({ label, short, selected = false, children }: { label: string; short: string; selected?: boolean; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const el = menu.current;
      if (!el?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        // Back to the pill, unless the focus is already somewhere else.
        if (el.contains(document.activeElement)) el.querySelector("summary")?.focus();
      } else if (el.contains(event.target as Node)) return;
      el.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details className="store-menu" ref={menu}>
      <summary className={selected ? "chip selected" : "chip"}>
        <span className="store-menu-label">{label}</span>
        <span className="store-menu-short" aria-hidden="true">
          {short}
        </span>
      </summary>
      <div className="store-menu-panel">{children}</div>
    </details>
  );
}

const plain = (text: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();

/** The brands in "More brands", with a box that narrows a long list as they type. `children` are the links, one per name. */
export function BrandList({ names, children }: { names: readonly string[]; children: readonly ReactNode[] }) {
  const [typed, setTyped] = useState("");
  const wanted = plain(typed);
  const matches = names.map((name) => plain(name).includes(wanted));
  return (
    <>
      <label className="store-menu-search">
        <span className="visually-hidden">Find a brand</span>
        <input type="search" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Find a brand" autoComplete="off" maxLength={80} />
      </label>
      <div className="store-menu-chips">{children.map((link, i) => (matches[i] ? link : null))}</div>
      <p className="store-menu-none muted small" role="status">
        {matches.includes(true) ? "" : "No brand by that name here."}
      </p>
    </>
  );
}
