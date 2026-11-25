// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActionResult } from "@/app/admin/actions";
import { CatalogPicker } from "@/components/admin/CatalogPicker";
import { GiftCardAmounts, GiftCardChooser, GiftCardProvider } from "@/components/admin/GiftCardEditor";
import { toCatalogProduct, type CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { FakeTremendous } from "./fake-tremendous";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const products = new FakeTremendous().products.map(toCatalogProduct) as CatalogProduct[];
let container: HTMLFormElement;
let root: Root;

beforeEach(() => {
  // The prize form: the chooser lives inside it, next to the fields it fills in.
  container = document.createElement("form");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

const buttons = (label: RegExp) => [...container.querySelectorAll("button")].filter((b) => label.test(b.textContent ?? ""));
const chooseButton = (name: string) => buttons(new RegExp(`^(Choose|Chosen) ${name}$`))[0]!;
const toggle = () => container.querySelector<HTMLButtonElement>(".gift-card-line button")!;
/** The one-line summary as read aloud (the logo is decorative). */
const line = () => {
  const copy = container.querySelector(".gift-card-line")!.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"], img').forEach((el) => el.remove());
  return copy.textContent!.trim();
};
const named = <T extends Element = HTMLInputElement>(name: string) => container.querySelector<T & Element>(`[name="${name}"]`) as unknown as T;
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The details fields a new gift card fills in, plus the chooser (and the amounts, when asked). */
function editor(props: { mode: "new" | "edit"; initialId?: string | null; mixed?: boolean; amounts?: ReactNode; refresh?: (p: ActionResult, f: FormData) => Promise<ActionResult> }) {
  return createElement(
    GiftCardProvider,
    { products, initialId: props.initialId ?? null },
    createElement(GiftCardChooser, { mode: props.mode, mixed: props.mixed, refresh: props.refresh }),
    createElement("input", { name: "name", defaultValue: props.mode === "edit" ? "Saved name" : "" }),
    createElement("input", { name: "brand", defaultValue: "" }),
    createElement("textarea", { name: "description", defaultValue: "" }),
    createElement("input", { name: "imageUrl", defaultValue: "" }),
    createElement("input", { name: "imageAlt", defaultValue: "" }),
    props.amounts ?? null,
  );
}

describe("CatalogPicker (the list)", () => {
  it("search and category narrow the list; Enter in the search box doesn't submit anything", () => {
    act(() => root.render(createElement(CatalogPicker, { products, onChoose: () => {} })));
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => type(search, "books"));
    expect(container.querySelectorAll(".catalog-item")).toHaveLength(1);
    expect(container.textContent).toContain("1 gift card.");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    search.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    act(() => type(search, "zzz"));
    expect(container.textContent).toContain("No gift cards match.");
    act(() => type(search, ""));
    const select = container.querySelector<HTMLSelectElement>("select")!;
    act(() => {
      select.value = "visa_card";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect([...container.querySelectorAll(".catalog-item strong")].map((s) => s.textContent)).toEqual(["Example Prepaid Card"]);
  });

  it("no word about the vendor in the list", () => {
    act(() => root.render(createElement(CatalogPicker, { products, onChoose: () => {} })));
    expect(container.textContent).not.toMatch(/Tremendous/);
  });
});

describe("a new gift card", () => {
  it("starts with the list open; choosing fills in the empty details, sends the card with the form and closes to one line", () => {
    act(() => root.render(editor({ mode: "new" })));
    named("brand").value = "Typed by the admin";
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("#gift-card-list")!.hasAttribute("hidden")).toBe(false);
    expect(new FormData(container).get("catalogProduct")).toBeNull();

    act(() => chooseButton("Example Coffee eGift").click());
    expect(named("name").value).toBe("Example Coffee eGift");
    expect(named("brand").value).toBe("Typed by the admin");
    expect(named<HTMLTextAreaElement>("description").value).toBe("Good for coffee & pastries at any example café.");
    expect(named("imageUrl").value).toBe("https://images.example.com/fake/coffee-card.png");
    expect(new FormData(container).get("catalogProduct")).toBe("FAKECOFFEE1");
    expect(line()).toBe("Gift card: Example Coffee eGift ($5–$100) · Change");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("#gift-card-list")!.hasAttribute("hidden")).toBe(true);
    expect(document.activeElement).toBe(toggle());
  });

  it("choosing another replaces what it filled, but never what the admin typed", () => {
    act(() => root.render(editor({ mode: "new" })));
    act(() => chooseButton("Example Coffee eGift").click());
    named<HTMLTextAreaElement>("description").value = "Our own words";
    act(() => toggle().click());
    act(() => chooseButton("Example Books Card").click());
    expect(named("name").value).toBe("Example Books Card");
    expect(named<HTMLTextAreaElement>("description").value).toBe("Our own words");
    expect(new FormData(container).get("catalogProduct")).toBe("FAKEBOOKS01");
  });
});

describe("editing a gift card", () => {
  it("shows one line with the saved card, pre-filled in the form; Change opens the list and moves focus to the search", () => {
    act(() => root.render(editor({ mode: "edit", initialId: "FAKECOFFEE1" })));
    expect(line()).toBe("Gift card: Example Coffee eGift ($5–$100) · Change");
    expect(new FormData(container).get("catalogProduct")).toBe("FAKECOFFEE1");
    expect(container.querySelector(".catalog-item")).toBeNull();
    const change = toggle();
    expect(change.getAttribute("aria-expanded")).toBe("false");
    expect(change.getAttribute("aria-controls")).toBe("gift-card-list");

    act(() => change.click());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(container.querySelector('input[type="search"]'));
    expect(chooseButton("Example Coffee eGift").getAttribute("aria-pressed")).toBe("true");
  });

  it("choosing another card changes what Save sends, and keeps the saved details", () => {
    act(() => root.render(editor({ mode: "edit", initialId: "FAKECOFFEE1" })));
    act(() => toggle().click());
    act(() => chooseButton("Example Prepaid Card").click());
    expect(new FormData(container).get("catalogProduct")).toBe("FAKEVISA001");
    expect(line()).toBe("Gift card: Example Prepaid Card ($1–$2,000) · Change");
    expect(named("name").value).toBe("Saved name");
    expect(named("imageUrl").value).toBe("");
  });

  it("a legacy card with a different product on some amounts says so, and sends no card until one is chosen", () => {
    act(() => root.render(editor({ mode: "edit", mixed: true })));
    expect(line()).toBe("Gift card: a different one for some amounts · Change");
    expect(new FormData(container).get("catalogProduct")).toBeNull();
  });

  it("Refresh reloads the list and says how it went", async () => {
    const refresh = async (): Promise<ActionResult> => ({ ok: true, message: "Catalog refreshed: 3 gift cards." });
    act(() => root.render(editor({ mode: "edit", initialId: "FAKECOFFEE1", refresh })));
    act(() => toggle().click());
    await act(async () => buttons(/^Refresh$/)[0]!.click());
    expect(container.textContent).toContain("Catalog refreshed: 3 gift cards.");
  });
});

describe("when the gift card list didn't load", () => {
  it("Refresh is still there (next to the note), so the list comes back without a reload (review r2)", async () => {
    let calls = 0;
    const refresh = async (): Promise<ActionResult> => ((calls += 1), { ok: false, message: "Couldn't load the Tremendous catalog." });
    act(() =>
      root.render(
        createElement(GiftCardProvider, { products: null, initialId: "FAKECOFFEE1" }, createElement(GiftCardChooser, { mode: "edit", note: "Couldn't load the gift card list right now.", refresh })),
      ),
    );
    expect(new FormData(container).get("catalogProduct")).toBe("FAKECOFFEE1");
    await act(async () => buttons(/^Refresh$/)[0]!.click());
    expect(calls).toBe(1);
    // The vendor's own message isn't shown here.
    expect(container.textContent).toContain("Couldn't refresh the list. Try again later.");
    expect(container.textContent).not.toMatch(/Tremendous/);
  });
});

describe("gift card amounts", () => {
  const amounts = (initialMode: "any" | "fixed", extra: Partial<Parameters<typeof GiftCardAmounts>[0]> = {}) =>
    createElement(GiftCardAmounts, {
      initialMode,
      minCents: null,
      maxCents: null,
      denominations: [
        { id: "d10", valueCents: 1000, pointCost: 100 },
        { id: "d50", valueCents: 5000, pointCost: 500 },
      ],
      dollarsPerPoint: 0.1,
      ...extra,
    });
  const table = () => container.querySelector("table.rows-table")!;
  const range = () => named("amountMin").closest(".form-grid")!;
  const radio = (value: string) => container.querySelector<HTMLInputElement>(`input[name="amountMode"][value="${value}"]`)!;

  it("Any amount: the range shows (the card's own limits as placeholders), the fixed table is hidden; switching needs no reload", () => {
    act(() => root.render(editor({ mode: "edit", initialId: "FAKEBOOKS01", amounts: amounts("any") })));
    expect(table().hasAttribute("hidden")).toBe(true);
    expect(range().hasAttribute("hidden")).toBe(false);
    expect(named("amountMin").placeholder).toBe("10");
    expect(named("amountMax").placeholder).toBe("50");
    expect(container.textContent).toContain("Lowest ($)");
    expect(container.textContent).toContain("Highest ($)");

    act(() => radio("fixed").click());
    expect(table().hasAttribute("hidden")).toBe(false);
    expect(range().hasAttribute("hidden")).toBe(true);
    expect(new FormData(container).get("amountMode")).toBe("fixed");
    expect(new FormData(container).get("denom.1.amount")).toBe("50");
  });

  it("Fixed amounts: the table, no product column; an amount the chosen card doesn't sell gets a short warning", () => {
    act(() => root.render(editor({ mode: "edit", initialId: "FAKEBOOKS01", amounts: amounts("fixed") })));
    expect(range().hasAttribute("hidden")).toBe(true);
    expect([...table().querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Amount ($)", "Points"]);
    expect(container.textContent).not.toContain("Not sold by this card");
    act(() => type(named("denom.2.amount"), "100"));
    expect(container.textContent).toContain("Not sold by this card");
    // A live points suggestion for the typed amount (at 10 points = $1).
    expect(named("denom.2.points").placeholder).toBe("1000");
  });
});
