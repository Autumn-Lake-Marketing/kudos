import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RollingNumber } from "@/components/RollingNumber";
import { rollingParts } from "@/lib/rolling-number";

const written = (text: string) => {
  const p = rollingParts(text);
  return p && p.prefix + new Intl.NumberFormat("en-US", p.format).format(p.value) + p.suffix;
};

describe("rollingParts", () => {
  it.each([
    ["1,250", 1250],
    ["0", 0],
    ["42%", 42],
    ["4.7", 4.7],
    ["$1,204.50", 1204.5],
    ["-$3.00", 3],
    ["−12", 12],
    ["+20", 20],
    ["1250", 1250],
  ])("%s rolls, and ends on exactly the same text", (text, value) => {
    expect(rollingParts(text)?.value).toBe(value);
    expect(written(text)).toBe(text);
  });

  it.each(["Unlimited", "", "—", "3 of 5", "12:30", "1,25", "1.2.3", "007"])("%s isn't one plain number, so it stays as text", (text) => {
    expect(rollingParts(text)).toBeNull();
  });
});

describe("RollingNumber, from the server", () => {
  it("is the real text, with no digits of its own (nothing for hydration to disagree on)", () => {
    const html = renderToStaticMarkup(createElement(RollingNumber, { text: "1,250" }));
    expect(html).toBe('<span class="rolling-number"><span class="rolling-number-text">1,250</span></span>');
  });

  it("text that isn't a number is left alone", () => {
    expect(renderToStaticMarkup(createElement(RollingNumber, { text: "Unlimited" }))).toBe("Unlimited");
  });
});
