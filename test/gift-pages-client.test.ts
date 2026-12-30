// @vitest-environment jsdom
/**
 * The browser side of the gift pages: the product gallery's arrow keys follow its previous / next
 * links, and the import page checks each listed gift's files before sending anything.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planItem } from "@/components/admin/GiftPhotoImport";
import { GalleryKeys } from "@/components/shop/GalleryKeys";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("GalleryKeys", () => {
  function setup() {
    const clicked: string[] = [];
    for (const which of ["prev", "next"]) {
      const a = document.createElement("a");
      a.dataset.gallery = which;
      a.href = `#${which}`;
      a.addEventListener("click", (e) => {
        e.preventDefault();
        clicked.push(which);
      });
      container.appendChild(a);
    }
    const input = document.createElement("input");
    container.appendChild(input);
    // React owns its own node (rendering into `container` would replace the links).
    const own = document.createElement("div");
    document.body.appendChild(own);
    root = createRoot(own);
    act(() => root.render(createElement(GalleryKeys)));
    return { clicked, input };
  }
  const press = (key: string, target: EventTarget = window, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));

  it("← and → follow the previous / next photo links", () => {
    const { clicked } = setup();
    press("ArrowRight");
    press("ArrowLeft");
    press("ArrowRight");
    expect(clicked).toEqual(["next", "prev", "next"]);
  });

  it("leaves typing, modifier keys and other keys alone", () => {
    const { clicked, input } = setup();
    press("ArrowRight", input);
    press("ArrowRight", window, { altKey: true });
    press("ArrowRight", window, { metaKey: true });
    press("Enter");
    expect(clicked).toEqual([]);
  });
});

describe("the import page's folder check (planItem)", () => {
  const jpeg = (bytes = 1000) => {
    const body = new Uint8Array(bytes);
    body.set([0xff, 0xd8, 0xff, 0xe0]);
    return new File([body], "x.jpg", { type: "image/jpeg" });
  };
  const png = () => {
    const body = new Uint8Array(1000);
    body.set([0x89, 0x50, 0x4e, 0x47]);
    return new File([body], "x.jpg", { type: "image/jpeg" });
  };
  const item = (images: string[]) => ({ slug: "jbl-go-4", description: "x", highlights: [], images });

  it("takes the listed files, in order, and ignores the rest", async () => {
    const a = jpeg();
    const b = jpeg();
    const files = new Map([["jbl-go-4/01.jpg", a], ["jbl-go-4/02.jpg", b], ["jbl-go-4/99.jpg", jpeg()], ["contact-sheet-1.jpg", jpeg()]]);
    expect(await planItem(item(["jbl-go-4/02.jpg", "jbl-go-4/01.jpg"]), files)).toEqual({ item: item(["jbl-go-4/02.jpg", "jbl-go-4/01.jpg"]), files: [b, a] });
  });

  it("reports a missing file, one over 2 MB, a body that isn't its extension, and too many bytes for one request", async () => {
    expect(await planItem(item(["jbl-go-4/01.jpg"]), new Map())).toMatchObject({ status: "error", message: "jbl-go-4/01.jpg isn't in the folder." });
    expect(await planItem(item(["jbl-go-4/01.jpg"]), new Map([["jbl-go-4/01.jpg", jpeg(2 * 1024 * 1024 + 1)]]))).toMatchObject({ status: "error", message: expect.stringMatching(/over 2 MB/) });
    expect(await planItem(item(["jbl-go-4/01.jpg"]), new Map([["jbl-go-4/01.jpg", png()]]))).toMatchObject({ status: "error", message: expect.stringMatching(/isn't a \.jpg image/) });
    const big = new Map(["01", "02"].map((n) => [`jbl-go-4/${n}.jpg`, jpeg(1.9 * 1024 * 1024)]));
    expect(await planItem(item(["jbl-go-4/01.jpg", "jbl-go-4/02.jpg"]), big)).toMatchObject({ status: "error", message: expect.stringMatching(/3\.75 MB/) });
  });
});
