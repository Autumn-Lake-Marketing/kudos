// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** NumberFlow's stand-in: writes down the values it's given (the animation itself is e2e's). */
const values: number[] = [];
vi.mock("@number-flow/react", () => ({
  default: ({ value }: { value: number }) => {
    if (values.at(-1) !== value) values.push(value);
    return createElement("i", { "data-digits": "" });
  },
}));
const { RollingNumber } = await import("@/components/RollingNumber");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let style: HTMLStyleElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  values.length = 0;
  // What globals.css does until the roll starts (unless motion is reduced).
  style = document.head.appendChild(document.createElement("style"));
  style.textContent = ".rolling-number:not([data-rolling]) .rolling-number-text { opacity: 0 }";
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  style.remove();
  vi.useRealTimers();
});

const show = (text: string) => act(() => root.render(createElement(RollingNumber, { text })));
/** One step at a time, so each one's effects run before the next. */
const wait = (ms: number) => {
  for (let t = 0; t < ms; t += 20) act(() => vi.advanceTimersByTime(20));
};
const digits = () => container.querySelectorAll("[data-digits]").length;
const state = () => container.querySelector(".rolling-number")?.getAttribute("data-rolling") ?? null;

describe("RollingNumber in the browser", () => {
  it("rolls from 0 to the value, then leaves only the text", () => {
    show("1,250");
    expect(container.textContent).toBe("1,250");
    wait(100);
    expect(values).toEqual([0, 1250]);
    expect([digits(), state()]).toEqual([1, "on"]);
    wait(1_000);
    expect([digits(), state()]).toEqual([0, "done"]);
    expect(container.textContent).toBe("1,250");
  });

  it("a new value rolls on from the old one", () => {
    show("1,250");
    wait(1_100);
    values.length = 0;
    show("1,130");
    expect([digits(), container.textContent]).toEqual([1, "1,130"]);
    wait(100);
    expect(values).toEqual([1250, 1130]);
    wait(1_000);
    expect([digits(), state()]).toEqual([0, "done"]);
  });

  it("reduced motion, or a script so late the number already shows: the text stays, nothing rolls", () => {
    style.textContent = "";
    show("1,250");
    wait(1_100);
    expect(values).toEqual([]);
    expect([digits(), state(), container.textContent]).toEqual([0, null, "1,250"]);
  });
});
