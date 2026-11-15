// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActionResult } from "@/app/admin/actions";
import { CatalogPicker } from "@/components/admin/CatalogPicker";
import { toCatalogProduct, type CatalogProduct } from "@/lib/fulfillment/tremendous/catalog-items";
import { FakeTremendous } from "./fake-tremendous";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const products = new FakeTremendous().products.map(toCatalogProduct) as CatalogProduct[];
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  window.requestAnimationFrame = (cb) => {
    cb(0);
    return 0;
  };
  HTMLElement.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

/** The new-prize form the picker fills in (it lives outside it, like on the page). */
function prizeForm() {
  const form = document.createElement("form");
  form.id = "prize-form";
  form.innerHTML = `
    <input name="name" /><input name="brand" /><textarea name="description"></textarea>
    <input name="imageUrl" /><input name="imageAlt" />
    <input name="denom.0.amount" /><input name="denom.1.amount" />`;
  document.body.appendChild(form);
  return form;
}
const field = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;
const buttons = (label: RegExp) => [...container.querySelectorAll("button")].filter((b) => label.test(b.textContent ?? ""));
const chooseButton = (name: string) => buttons(new RegExp(`^(Choose|Chosen) ${name}$`))[0]!;
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("CatalogPicker on a new gift card", () => {
  it("choosing fills in the empty fields and links the product to the form", () => {
    const form = prizeForm();
    field(form, "brand").value = "Typed by the admin";
    act(() => root.render(createElement(CatalogPicker, { products, mode: "new", formId: "prize-form" })));
    act(() => chooseButton("Example Coffee eGift").click());
    expect(field(form, "name").value).toBe("Example Coffee eGift");
    expect(field(form, "brand").value).toBe("Typed by the admin");
    expect((form.elements.namedItem("description") as HTMLTextAreaElement).value).toBe("Good for coffee & pastries at any example café.");
    expect(field(form, "imageUrl").value).toBe("https://images.example.com/fake/coffee-card.png");
    const hidden = container.querySelector<HTMLInputElement>('input[name="catalogProduct"]')!;
    expect(hidden.getAttribute("form")).toBe("prize-form");
    expect(hidden.value).toBe("FAKECOFFEE1");
    expect(new FormData(form).get("catalogProduct")).toBe("FAKECOFFEE1");
    expect(chooseButton("Example Coffee eGift").getAttribute("aria-pressed")).toBe("true");
  });

  it("choosing another replaces what it filled, but never what the admin typed", () => {
    const form = prizeForm();
    act(() => root.render(createElement(CatalogPicker, { products, mode: "new", formId: "prize-form" })));
    act(() => chooseButton("Example Coffee eGift").click());
    field(form, "description").value = "Our own words";
    act(() => chooseButton("Example Books Card").click());
    expect(field(form, "name").value).toBe("Example Books Card");
    expect(field(form, "description").value).toBe("Our own words");
    expect(new FormData(form).get("catalogProduct")).toBe("FAKEBOOKS01");
  });

  it("warns about typed amounts the product doesn't sell", () => {
    const form = prizeForm();
    act(() => root.render(createElement(CatalogPicker, { products, mode: "new", formId: "prize-form" })));
    act(() => chooseButton("Example Books Card").click());
    act(() => type(field(form, "denom.0.amount"), "25"));
    expect(container.textContent).not.toContain("isn't available");
    act(() => type(field(form, "denom.1.amount"), "3000"));
    expect(container.textContent).toContain("Example Books Card allows $10–$50; $3,000 isn't available.");
  });

  it("search and category narrow the list; Enter in the search box doesn't submit anything", () => {
    act(() => root.render(createElement(CatalogPicker, { products, mode: "new", formId: "prize-form" })));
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
});

describe("CatalogPicker on an existing gift card", () => {
  it("shows the current product, and choosing opens 'Use this gift card' for all amounts or one", async () => {
    const calls: FormData[] = [];
    const apply = async (_prev: ActionResult, fd: FormData): Promise<ActionResult> => {
      calls.push(fd);
      return { ok: true, message: "Every amount now uses Example Prepaid Card." };
    };
    const amounts = [
      { id: "d10", valueCents: 1000 },
      { id: "d25", valueCents: 2500 },
    ];
    act(() => root.render(createElement(CatalogPicker, { products, mode: "edit", prizeId: "p1", amounts, chosenId: "FAKECOFFEE1", apply })));
    expect(container.textContent).toContain("Every amount uses Example Coffee eGift ($5–$100).");
    expect(buttons(/Use this gift card/)).toHaveLength(0);
    act(() => chooseButton("Example Prepaid Card").click());
    const scope = container.querySelector<HTMLSelectElement>('select[name="scope"]')!;
    expect([...scope.options].map((o) => o.textContent)).toEqual(["All amounts", "$10 only", "$25 only"]);
    await act(async () => buttons(/Use this gift card/)[0]!.click());
    expect(calls).toHaveLength(1);
    expect(Object.fromEntries(calls[0]!.entries())).toEqual({ prizeId: "p1", productId: "FAKEVISA001", scope: "all" });
    expect(container.textContent).toContain("Every amount now uses Example Prepaid Card.");
  });
});
