// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActionResult } from "@/app/admin/actions";
import { BulkPointsForm, type BulkPerson } from "@/components/admin/BulkPointsForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PEOPLE: BulkPerson[] = [
  { id: "p1", name: "Ana Lane", email: "ana@example.com", available: 40 },
  { id: "p2", name: "Ben Lane", email: "ben@example.com", available: 5 },
  { id: "p3", name: "Cy Sample", email: "cy@example.com", available: 100 },
];

let container: HTMLDivElement;
let root: Root;
let calls: FormData[];

const action = async (_prev: ActionResult, fd: FormData): Promise<ActionResult> => {
  calls.push(fd);
  await new Promise((r) => setTimeout(r, 10));
  return { ok: true, message: `Added ${fd.get("amount")} points to ${fd.getAll("personId").length} people.` };
};

const $ = <T extends Element>(sel: string) => container.querySelector<T>(sel)!;
const buttonNamed = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === text || b.textContent?.startsWith(text))!;
const box = (id: string) => $<HTMLInputElement>(`input[name="personId"][value="${id}"]`);
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));

/** Types into a controlled input the way React listens for it. */
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = (el: HTMLElement) => act(() => el.click());

/** Press Review, then (after a real pause, not the same double click) Confirm. */
async function reviewAndConfirm() {
  click(buttonNamed("Review"));
  await act(async () => void (await new Promise((r) => setTimeout(r, 450))));
  click(buttonNamed("Confirm"));
  await settle();
}

beforeEach(() => {
  calls = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  // Admin → Points → Give points is for owners and super admins (canManageGiving()).
  act(() => root.render(createElement(BulkPointsForm, { people: PEOPLE, action, requestKey: "11111111-2222-4333-8444-555555555555", superAdmin: true, presets: [0, 10, 25, 50], dollarsPerPoint: 0.1 })));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("bulk points form", () => {
  it("search narrows the list; select all picks only who's shown; picks survive a new search", () => {
    type($<HTMLInputElement>('input[type="search"]'), "lane");
    expect(box("p3").closest("li")!.hidden).toBe(true);
    click(buttonNamed("Select all 2 shown"));
    expect([box("p1").checked, box("p2").checked, box("p3").checked]).toEqual([true, true, false]);
    type($<HTMLInputElement>('input[type="search"]'), "cy");
    expect(box("p1").checked).toBe(true);
    expect(container.textContent).toContain("2 picked.");
  });

  it("previews the total, reviews, and sends everyone in one request once confirmed", async () => {
    click(buttonNamed("Select everyone"));
    type($<HTMLInputElement>('input[name="amount"]'), "25");
    type($<HTMLInputElement>('input[name="reason"]'), "Launch week thank-you");
    expect(container.textContent).toContain("Add 25 points to each of 3 people: 75 points in all.");
    await reviewAndConfirm();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.getAll("personId")).toEqual(["p1", "p2", "p3"]);
    expect(calls[0]!.get("reason")).toBe("Launch week thank-you");
    expect($('[role="status"]').textContent).toBe("Added 25 points to 3 people.");
    // Cleared, so it can't be sent twice by accident.
    expect(box("p1").checked).toBe(false);
    expect($<HTMLInputElement>('input[name="amount"]').value).toBe("");
  });

  it("a double click on Review doesn't confirm it", async () => {
    click(box("p1"));
    type($<HTMLInputElement>('input[name="amount"]'), "10");
    type($<HTMLInputElement>('input[name="reason"]'), "Thanks");
    click(buttonNamed("Review"));
    click(buttonNamed("Confirm"));
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("taking away more than someone has is flagged before sending, and Review stays off", () => {
    click(buttonNamed("Select everyone"));
    type($<HTMLInputElement>('input[name="amount"]'), "-10");
    type($<HTMLInputElement>('input[name="reason"]'), "Fix a duplicate");
    expect(container.textContent).toContain("That would take Ben Lane (5 available) below zero.");
    expect(buttonNamed("Review").disabled).toBe(true);
    click(box("p2"));
    expect(buttonNamed("Review").disabled).toBe(false);
  });
});
