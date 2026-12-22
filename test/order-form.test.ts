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
vi.mock("@/lib/auth/guards", () => ({ requireFulfilmentPage: async () => ({ access: "admin" }) }));
vi.mock("@/lib/data", () => ({
  getUserStore: async () => ({
    getRedemption: async () => ({
      id: "shirt", prizeId: "tee", personId: "member", prizeName: "T-shirt", points: 200,
      requestedAt: new Date(), status: ctx.status,
    }),
    getPerson: async () => ({ id: "member", realName: "E2E Member" }),
    getPrize: async () => ({ id: "tee", type: "apparel" }),
    getPrizeSourcing: async () => null,
    listGiftOrders: async () => ctx.saved ? [{ redemptionId: "shirt", orderNumber: "FIRST", actualPaidCents: 5000 }] : [],
  }),
}));
vi.mock("@/app/admin/rewards/actions", () => ({
  recordOrderAction: async () => ({ ok: true, message: "Already ordered by another admin. Nothing changed." }),
  shipOrderAction: ctx.ship,
}));
vi.mock("next/link", () => ({ default: () => null }));

it.each(["ordered", "approved"])("keeps the result but never copies private %s fields into tracking", async (status) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  ctx.status = status;
  ctx.saved = false;
  ctx.ship.mockClear();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const refresh = () => act(async () => root.render(await OrderQueuePage({ searchParams: Promise.resolve({ request: "shirt" }) })));
  const field = (name: string) => host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  const submit = () => act(async () => host.querySelector("form")!.requestSubmit());
  try {
    await refresh();
    field("orderNumber").value = "FAKE-SHIRT-123";
    field("actualPaid").value = "57.23";
    await submit();
    ctx.status = "ordered";
    ctx.saved = true;
    await refresh();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Nothing changed.");
    for (const name of ["trackingUrl", "trackingNumber", "trackingCarrier"]) expect(field(name).value).toBe("");
    field("trackingUrl").value = "https://tracking.example.com/shirt";
    await submit();
    expect(ctx.ship).toHaveBeenCalledOnce();
    expect(Object.fromEntries(ctx.ship.mock.calls[0]![1])).toEqual({
      id: "shirt", kind: "request", trackingUrl: "https://tracking.example.com/shirt", trackingNumber: "", trackingCarrier: "",
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
