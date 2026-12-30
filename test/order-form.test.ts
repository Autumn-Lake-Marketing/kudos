// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import OrderQueuePage from "@/app/admin/rewards/orders/page";

// Render the same order card twice, as a refreshed server component would.
// A fresh HTML snapshot cannot detect reuse of an uncontrolled input.
const ctx = vi.hoisted(() => ({
  status: "approved",
  saved: false,
  ship: vi.fn(async (_prev: unknown, _data: FormData) => ({ ok: true, message: "Shipped." })),
}));
vi.mock("@/lib/auth/guards", () => ({ requireFulfilmentPage: async () => ({ access: "admin", email: "Buyer@example.com" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ({
    getRedemption: async () => ({
      id: "shirt", prizeId: "tee", personId: "member", prizeName: "T-shirt", optionLabel: "Medium / Navy", points: 200,
      requestedAt: new Date(), status: ctx.status,
    }),
    getPerson: async () => ({ id: "member", realName: "E2E Member" }),
    getPrize: async () => ({ id: "tee", type: "apparel" }),
    getPrizeSourcing: async () => null,
    listGiftOrders: async () => ctx.saved ? [{ redemptionId: "shirt", orderNumber: "FIRST", actualPaidCents: 5000 }] : [],
    listOrderClaims: async () => [{ id: "c", redemptionId: "shirt", directGiftId: null, claimedBy: "buyer@example.com", claimedByPersonId: null, claimedAt: new Date() }],
  }),
  getPointsWriter: async () => ({ listOrderDms: async () => [], statusLink: async () => null }),
}));
vi.mock("@/app/admin/rewards/actions", () => ({
  ...Object.fromEntries(["claimOrderAction", "releaseOrderAction", "deliveredOrderAction", "cancelDirectGiftAction", "retryOrderDmAction", "replaceStatusLinkAction"].map((name) => [name, async () => null])),
  recordOrderAction: async () => ({ ok: true, message: "Already ordered by another admin. Nothing changed." }),
  shipOrderAction: ctx.ship,
}));
vi.mock("next/link", () => ({ default: () => null }));

/** Types into a React input the way a person does. */
function type(input: HTMLInputElement | HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

it.each(["ordered", "approved"])("keeps the result but never copies private %s fields into tracking", async (status) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  ctx.status = status;
  ctx.saved = false;
  ctx.ship.mockClear();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const refresh = () => act(async () => root.render(await OrderQueuePage({ searchParams: Promise.resolve({ request: "shirt" }) })));
  const field = (name: string) => host.querySelector<HTMLInputElement>(`form.order-form [name="${name}"]`)!;
  const submit = () => act(async () => host.querySelector<HTMLFormElement>("form.order-form")!.requestSubmit());
  try {
    await refresh();
    // The store isn't assumed; over the shirt's $20.00 the form asks them to say they know.
    expect(field("retailer").value).toBe("");
    expect(host.querySelector("h2")?.textContent).toBe("T-shirt · Medium / Navy");
    await act(async () => {
      type(field("retailer"), "Shirt Shop");
      type(field("orderNumber"), "FAKE-SHIRT-123");
      type(field("actualPaid"), "57.23");
    });
    expect(host.textContent).toContain("That's $37.23 more than its points are worth ($20.00).");
    field("overPriceOk").checked = true;
    await submit();
    ctx.status = "ordered";
    ctx.saved = true;
    await refresh();
    expect(host.querySelector('.order-step [role="status"]')?.textContent).toContain("Nothing changed.");
    for (const name of ["trackingUrl", "trackingNumber", "trackingCarrier"]) expect(field(name).value).toBe("");
    expect(field("shareable").checked).toBe(false);
    field("trackingCarrier").value = "Other";
    field("trackingUrl").value = "https://tracking.example.com/shirt";
    await submit();
    expect(ctx.ship).toHaveBeenCalledOnce();
    expect(Object.fromEntries(ctx.ship.mock.calls[0]![1])).toEqual({
      id: "shirt", kind: "request", trackingUrl: "https://tracking.example.com/shirt", trackingNumber: "", trackingCarrier: "Other",
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
