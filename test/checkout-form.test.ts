// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CheckoutForm, type CheckoutResult } from "@/components/shop/CheckoutForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

/** A checkout action that refuses after a short wait (like a server round trip). */
function slowAction(message = "Sorry, that one just ran out of stock.") {
  const calls: FormData[] = [];
  const action = async (_prev: CheckoutResult, fd: FormData): Promise<CheckoutResult> => {
    calls.push(fd);
    await new Promise((r) => setTimeout(r, 20));
    return { ok: false, message };
  };
  return { action, calls };
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));

function render(action: (prev: CheckoutResult, fd: FormData) => Promise<CheckoutResult>) {
  act(() => {
    root.render(
      createElement(CheckoutForm, { action, submitLabel: "Request it for 250 points" }, createElement("input", { type: "hidden", name: "requestKey", value: "key-0000000000000001" })),
    );
  });
}
const button = () => container.querySelector("button")!;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("checkout button", () => {
  it("is disabled from the first click, and a double click sends the request once", async () => {
    const slow = slowAction();
    render(slow.action);
    await act(async () => {
      button().click();
      button().click();
      container.querySelector("form")!.requestSubmit();
    });
    expect(slow.calls).toHaveLength(1);
    expect(slow.calls[0]!.get("requestKey")).toBe("key-0000000000000001");
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe("Placing your request…");
  });

  it("comes back after a refusal so they can fix it and try again (with the same page key)", async () => {
    const slow = slowAction();
    render(slow.action);
    await act(async () => button().click());
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Sorry, that one just ran out of stock.");
    expect(button().disabled).toBe(false);
    await act(async () => button().click());
    await settle();
    expect(slow.calls).toHaveLength(2);
    expect(slow.calls[1]!.get("requestKey")).toBe("key-0000000000000001");
  });

  it("a double click during a slow answer still sends it once (no second one queued behind it)", async () => {
    const slow = slowAction();
    render(slow.action);
    await act(async () => {
      button().click();
      container.querySelector("form")!.requestSubmit();
    });
    await settle();
    expect(slow.calls).toHaveLength(1);
  });
});
