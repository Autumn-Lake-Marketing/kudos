// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/app/admin/actions";
import { ORDER_HELP_TEXT, SortablePrizeList, type SortablePrize } from "@/components/admin/SortablePrizeList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROW = 60;
let container: HTMLDivElement;
let root: Root;
let restoreRect: () => void;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  // jsdom has no layout: give each row (and its handle) a place in a 60px-per-row list, so the
  // keyboard sensor can move between them like in a browser.
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const row = this.closest("li[data-prize-id]");
    if (!row) return original.call(this);
    const index = [...row.parentElement!.children].indexOf(row);
    const top = index * ROW;
    const isHandle = this !== row;
    const rect = { x: 0, y: top, top, left: 0, width: isHandle ? 44 : 600, height: isHandle ? 44 : ROW, right: isHandle ? 44 : 600, bottom: top + (isHandle ? 44 : ROW) };
    return { ...rect, toJSON: () => rect } as DOMRect;
  };
  restoreRect = () => void (Element.prototype.getBoundingClientRect = original);
});

afterEach(() => {
  act(() => root.unmount());
  restoreRect();
  container.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const prizes: SortablePrize[] = ["Coffee card", "Team lunch", "Extra PTO"].map((name, i) => ({
  id: `p${i + 1}`,
  name,
  content: createElement("div", { className: "admin-prize-name" }, createElement("a", { href: `/admin/prizes/p${i + 1}` }, name), createElement("button", { type: "button", className: "edit" }, "Edit")),
}));

const order = () => [...container.querySelectorAll("li[data-prize-id]")].map((li) => li.getAttribute("data-prize-id"));
const handle = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="Move ${name}"]`)!;
const status = () => container.querySelector(".order-status")!.textContent;

function render(save: (ids: string[]) => Promise<ActionResult>) {
  act(() => root.render(createElement(SortablePrizeList, { prizes, save })));
}

async function key(target: HTMLElement, code: string) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { code, key: code === "Space" ? " " : code, bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** Keyboard: Space to pick up, arrow down `steps` times, Space to drop. */
async function moveDown(name: string, steps: number) {
  const h = handle(name);
  h.focus();
  await key(h, "Space");
  for (let i = 0; i < steps; i++) await key(h, "ArrowDown");
  await key(h, "Space");
}

describe("Admin > Prizes drag and drop (SortablePrizeList)", () => {
  it("each row has a visible, labelled handle; the row's own links and buttons stay as they were", () => {
    render(async () => ({ ok: true, message: "Saved" }));
    for (const p of prizes) {
      const h = handle(p.name);
      expect(h, p.name).toBeTruthy();
      expect(h.type).toBe("button");
      expect(h.getAttribute("aria-roledescription")).toBe("sortable");
    }
    expect(container.textContent).toContain(ORDER_HELP_TEXT);
    // Only the handle starts a drag: the links and Edit buttons carry no drag listeners or roles.
    expect(container.querySelectorAll("li[data-prize-id] a")).toHaveLength(3);
    for (const b of container.querySelectorAll("button.edit")) expect(b.getAttribute("aria-roledescription")).toBeNull();
    expect(order()).toEqual(["p1", "p2", "p3"]);
  });

  it("keyboard reorder saves the whole new order on drop and says Saved", async () => {
    const save = vi.fn(async (_ids: string[]) => ({ ok: true, message: "Saved" }) as ActionResult);
    render(save);
    await moveDown("Coffee card", 2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toEqual(["p2", "p3", "p1"]);
    expect(order()).toEqual(["p2", "p3", "p1"]);
    expect(status()).toBe("Saved");
  });

  it("a refused save puts the list back and says why", async () => {
    render(async () => ({ ok: false, message: "The prize list changed. Reload the page and try again." }));
    await moveDown("Coffee card", 1);
    expect(order()).toEqual(["p1", "p2", "p3"]);
    expect(status()).toBe("The prize list changed. Reload the page and try again. The list is back as it was.");
    expect(container.querySelector(".order-status")!.className).toContain("error");
  });

  it("a failed request (network) rolls back too", async () => {
    render(async () => {
      throw new Error("offline");
    });
    await moveDown("Team lunch", 1);
    expect(order()).toEqual(["p1", "p2", "p3"]);
    expect(status()).toMatch(/Couldn't save the new order\. Try again\. The list is back as it was\./);
  });

  it("Escape cancels without saving", async () => {
    const save = vi.fn(async () => ({ ok: true, message: "Saved" }) as ActionResult);
    render(save);
    const h = handle("Coffee card");
    h.focus();
    await key(h, "Space");
    await key(h, "ArrowDown");
    await key(h, "Escape");
    expect(save).not.toHaveBeenCalled();
    expect(order()).toEqual(["p1", "p2", "p3"]);
  });
});
