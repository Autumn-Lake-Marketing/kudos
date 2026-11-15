// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StickySide } from "@/components/StickySide";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

/** jsdom has no layout: give every <aside> this height. */
function asideHeight(px: number) {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return this.tagName === "ASIDE" ? px : 0;
    },
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  window.innerHeight = 900;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
});

const render = () =>
  act(() => root.render(createElement(StickySide, { className: "home-side", "aria-label": "Your kudos" }, "Your kudos")));
const aside = () => container.querySelector("aside")!;

describe("StickySide", () => {
  it("sticks when it fits in the window", () => {
    asideHeight(500);
    render();
    expect(aside().hasAttribute("data-sticky")).toBe(true);
    expect(aside().className).toBe("home-side");
    expect(aside().getAttribute("aria-label")).toBe("Your kudos");
  });

  it("scrolls with the page when it's taller than the window, so nothing is hidden", () => {
    asideHeight(1200);
    render();
    expect(aside().hasAttribute("data-sticky")).toBe(false);
  });

  it("checks again when the window changes size", () => {
    asideHeight(800);
    render();
    expect(aside().hasAttribute("data-sticky")).toBe(true);
    act(() => {
      window.innerHeight = 700;
      window.dispatchEvent(new Event("resize"));
    });
    expect(aside().hasAttribute("data-sticky")).toBe(false);
  });
});
