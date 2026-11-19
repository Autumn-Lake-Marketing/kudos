import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person, Prize, Redemption } from "@/lib/domain/types";
import { ProviderConfigError, ProviderDisabledError, ProviderOrderError, type FulfillmentOrder } from "@/lib/fulfillment/provider";
import { TremendousClient } from "@/lib/fulfillment/tremendous/client";
import { isSandbox, TREMENDOUS_PRODUCTION_URL, TREMENDOUS_SANDBOX_URL, tremendousBaseUrl, tremendousConfig } from "@/lib/fulfillment/tremendous/config";
import { amountFits, TremendousGiftCardProvider } from "@/lib/fulfillment/tremendous/provider";
import { FAKE_FUNDING_SOURCE, FAKE_KEY, FakeTremendous, SANDBOX, TREMENDOUS_ON } from "./fake-tremendous";

const person: Person = {
  id: "person-1",
  slackUserId: "U0TEST01",
  email: "maya.cohen@example.com",
  displayName: "maya",
  realName: "Maya Cohen",
  avatarUrl: null,
  title: null,
  isActive: true,
  isBot: false,
};

function giftCard(productId: string | null = "FAKECOFFEE1"): Prize {
  return {
    id: "prize-coffee",
    type: "gift_card",
    category: "gift_cards",
    name: "Coffee gift card",
    description: "",
    brand: "Example Coffee",
    pointCost: null,
    stock: null,
    isPublished: true,
    isArchived: false,
    isExample: true,
    sortOrder: 0,
    denominations: [{ id: "denom-25", prizeId: "prize-coffee", valueCents: 2500, pointCost: 250, isActive: true, sortOrder: 0, tremendousProductId: productId }],
    variants: [],
    images: [],
    createdAt: new Date(),
  };
}

function redemption(extra: Partial<Redemption> = {}): Redemption {
  return {
    id: "11111111-2222-4333-8444-555555555555",
    personId: person.id,
    prizeId: "prize-coffee",
    denominationId: "denom-25",
    variantId: null,
    prizeName: "Coffee gift card",
    optionLabel: "$25",
    points: 250,
    stockReserved: false,
    status: "approved",
    shipping: null,
    trackingUrl: null,
    adminNote: null,
    provider: "manual",
    providerRef: null,
    providerStatus: null,
    providerMessage: null,
    providerUpdatedAt: null,
    requestedAt: new Date(),
    approvedAt: new Date(),
    orderedAt: null,
    shippedAt: null,
    deliveredAt: null,
    declinedAt: null,
    cancelledAt: null,
    ...extra,
  };
}

const order = (r: Partial<Redemption> = {}, productId: string | null = "FAKECOFFEE1"): FulfillmentOrder => ({ redemption: redemption(r), prize: giftCard(productId), person });

let fake: FakeTremendous;
let fetchSpy: ReturnType<typeof vi.fn>;
const adapter = (env: Record<string, string> = TREMENDOUS_ON) => new TremendousGiftCardProvider(env, fake.fetch);

beforeEach(() => {
  fake = new FakeTremendous();
  // Nothing in these tests may reach the real network.
  fetchSpy = vi.fn(async () => {
    throw new Error("unexpected real fetch");
  });
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  expect(fetchSpy).not.toHaveBeenCalled();
});

describe("config", () => {
  it("defaults to the sandbox; production only when KUDOS_TREMENDOUS_BASE_URL says so", () => {
    expect(tremendousBaseUrl({})).toBe(TREMENDOUS_SANDBOX_URL);
    expect(TREMENDOUS_SANDBOX_URL).toBe("https://testflight.tremendous.com/api/v2");
    expect(tremendousBaseUrl({ KUDOS_TREMENDOUS_BASE_URL: "  " })).toBe(TREMENDOUS_SANDBOX_URL);
    expect(isSandbox({})).toBe(true);
    expect(tremendousBaseUrl({ KUDOS_TREMENDOUS_BASE_URL: `${TREMENDOUS_PRODUCTION_URL}/` })).toBe(TREMENDOUS_PRODUCTION_URL);
    expect(isSandbox({ KUDOS_TREMENDOUS_BASE_URL: TREMENDOUS_PRODUCTION_URL })).toBe(false);
    expect(new TremendousGiftCardProvider({}).label).toBe("Tremendous gift cards (sandbox)");
    expect(new TremendousGiftCardProvider({ KUDOS_TREMENDOUS_BASE_URL: TREMENDOUS_PRODUCTION_URL }).label).toBe("Tremendous gift cards (live account)");
  });

  it("names what's missing or wrong, never the values", () => {
    expect(tremendousConfig({})).toEqual({
      ok: false,
      problems: ["KUDOS_TREMENDOUS_API_KEY is empty", "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID is empty"],
    });
    const bad = tremendousConfig({ KUDOS_TREMENDOUS_API_KEY: FAKE_KEY, KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: "not an id", KUDOS_TREMENDOUS_BASE_URL: "http://plain.example.com" });
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(bad)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(bad)).toMatch(/doesn't look like a Tremendous funding source id.*must be an https/);
    // The funding source is read from the env, not pinned to one value.
    for (const id of [FAKE_FUNDING_SOURCE, "Q5VJ2HHF3Z3Q", "BALANCE"]) {
      expect(tremendousConfig({ KUDOS_TREMENDOUS_API_KEY: FAKE_KEY, KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: id })).toEqual({
        ok: true,
        config: { apiKey: FAKE_KEY, fundingSourceId: id, baseUrl: TREMENDOUS_SANDBOX_URL },
      });
    }
  });
});

describe("turned off or not set up", () => {
  it("with the flag off every call refuses with the existing 'turned off' error and makes no HTTP call", async () => {
    for (const env of [{}, { ...TREMENDOUS_ON, KUDOS_TREMENDOUS_ENABLED: "" }, { ...TREMENDOUS_ON, KUDOS_TREMENDOUS_ENABLED: "true" }]) {
      const off = adapter(env);
      expect(off.isEnabled()).toBe(false);
      const calls = [
        off.placeOrder(order(), { providerRef: null }),
        off.checkOrder(order()),
        off.issueGiftCardCode(order({ status: "ordered", providerRef: "ORD1" }), { code: null }),
        off.markShipped(order(), { trackingUrl: null }),
        off.markDelivered(order()),
        off.searchProducts("coffee"),
        off.balance(),
      ];
      for (const call of calls) await expect(call).rejects.toBeInstanceOf(ProviderDisabledError);
    }
    await expect(adapter({}).placeOrder(order(), { providerRef: null })).rejects.toThrow(
      'The tremendous provider is turned off (KUDOS_TREMENDOUS_ENABLED is not "1"), so nothing was ordered. Fulfill this one manually.',
    );
    expect(fake.calls).toHaveLength(0);
  });

  it("with the flag on but settings missing, refuses clearly before any HTTP call", async () => {
    const provider = adapter({ KUDOS_TREMENDOUS_ENABLED: "1" });
    await expect(provider.placeOrder(order(), { providerRef: null })).rejects.toBeInstanceOf(ProviderConfigError);
    await expect(provider.placeOrder(order(), { providerRef: null })).rejects.toThrow(
      "Tremendous is turned on but not set up: KUDOS_TREMENDOUS_API_KEY is empty; KUDOS_TREMENDOUS_FUNDING_SOURCE_ID is empty. Nothing was ordered.",
    );
    await expect(provider.balance()).rejects.toThrow(
      "Tremendous is turned on but not set up: KUDOS_TREMENDOUS_API_KEY is empty; KUDOS_TREMENDOUS_FUNDING_SOURCE_ID is empty.",
    );
    await expect(provider.balance()).rejects.not.toThrow(/Nothing was ordered/);
    await expect(provider.searchProducts("coffee")).rejects.toBeInstanceOf(ProviderConfigError);
    expect(fake.calls).toHaveLength(0);
  });

  it("refuses an amount with no Tremendous product mapped, before any HTTP call", async () => {
    await expect(adapter().placeOrder(order({}, null), { providerRef: null })).rejects.toThrow(
      "The $25 amount of “Coffee gift card” isn't linked to a Tremendous product yet. Pick its gift card from the catalog on the prize's edit page, then retry. Nothing was ordered.",
    );
    await expect(adapter().placeOrder(order({ denominationId: "gone" }), { providerRef: null })).rejects.toThrow(/has no gift card amount/);
    expect(fake.calls).toHaveLength(0);
  });

  it("reports which settings are present, never their values", () => {
    const configured = adapter({ ...TREMENDOUS_ON }).configured();
    expect(configured).toEqual({ KUDOS_TREMENDOUS_API_KEY: true, KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: true, KUDOS_TREMENDOUS_BASE_URL: false });
    expect(JSON.stringify(configured)).not.toContain(FAKE_KEY);
  });
});

describe("placing an order", () => {
  it("POSTs one LINK reward with external_id = the redemption id, and returns the order id and link", async () => {
    const placed = await adapter().placeOrder(order(), { providerRef: null });
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call).toMatchObject({ method: "POST", url: `${SANDBOX}/orders`, authorization: `Bearer ${FAKE_KEY}` });
    expect(call.body).toEqual({
      external_id: "11111111-2222-4333-8444-555555555555",
      payment: { funding_source_id: FAKE_FUNDING_SOURCE },
      reward: {
        products: ["FAKECOFFEE1"],
        value: { denomination: 25, currency_code: "USD" },
        recipient: { name: "Maya Cohen", email: "maya.cohen@example.com" },
        delivery: { method: "LINK" },
      },
    });
    expect(placed).toEqual({
      providerRef: fake.orders[0]!.id,
      giftCardCode: expect.stringMatching(/^https:\/\/testflight\.tremendous\.com\/rewards\/redeem\/FAKELINK-/),
      vendorStatus: "EXECUTED",
      note: null,
    });
    expect(fake.purchases).toBe(1);
  });

  it("uses KUDOS_TREMENDOUS_BASE_URL when it's set (and only then)", async () => {
    fake = new FakeTremendous(TREMENDOUS_PRODUCTION_URL);
    await adapter({ ...TREMENDOUS_ON, KUDOS_TREMENDOUS_BASE_URL: TREMENDOUS_PRODUCTION_URL }).placeOrder(order(), { providerRef: null });
    expect(fake.calls[0]!.url).toBe(`${TREMENDOUS_PRODUCTION_URL}/orders`);
  });

  it("a retry after a timeout reuses the order Tremendous already made: one purchase", async () => {
    // Tremendous made the order, but the answer never reached us.
    fake.failNext(/^POST \/orders$/, "timeout", { afterHandling: true });
    const first = adapter().placeOrder(order(), { providerRef: null });
    await expect(first).rejects.toBeInstanceOf(ProviderOrderError);
    await expect(adapter().placeOrder(order(), { providerRef: null })).resolves.toMatchObject({ providerRef: fake.orders[0]!.id });
    expect(fake.orders).toHaveLength(1);
    expect(fake.purchases).toBe(1);
    // The replay (201) carried no link, so a fresh one was generated for the same reward.
    expect(fake.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /orders", "POST /orders", `POST /rewards/${fake.orders[0]!.reward.id}/generate_link`]);
  });

  it("on a 409 (same redemption, different details) it reuses the existing order instead of buying again", async () => {
    const first = await adapter().placeOrder(order(), { providerRef: null });
    // The admin remapped the amount to another product, then retried.
    const again = await adapter().placeOrder(order({}, "FAKEBOOKS01"), { providerRef: null });
    expect(again.providerRef).toBe(first.providerRef);
    expect(again.giftCardCode).toMatch(/FAKELINK-/);
    expect(fake.orders).toHaveLength(1);
    expect(fake.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /orders",
      "POST /orders",
      "GET /orders/11111111-2222-4333-8444-555555555555",
      `POST /rewards/${fake.orders[0]!.reward.id}/generate_link`,
    ]);
  });

  it("an order waiting for approval is reported as pending (with its id); checking it later never buys", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    const placed = await adapter().placeOrder(order(), { providerRef: null });
    const id = fake.orders[0]!.id;
    expect(placed).toEqual({ providerRef: id, pending: true, vendorStatus: "PENDING APPROVAL" });
    expect(fake.purchases).toBe(0);

    const pendingRedemption = { provider: "tremendous" as const, providerRef: id, providerStatus: "pending" as const };
    await expect(adapter().checkOrder(order(pendingRedemption))).resolves.toMatchObject({ pending: true });
    fake.setStatus(id, "EXECUTED");
    await expect(adapter().checkOrder(order(pendingRedemption))).resolves.toMatchObject({ providerRef: id, giftCardCode: expect.stringMatching(/FAKELINK-/) });
    expect(fake.calls.filter((c) => c.method === "POST" && c.path === "/orders")).toHaveLength(1);
    expect(fake.orders).toHaveLength(1);
  });

  it("checking finds the order by redemption id when no order id was saved, and says so when there's none", async () => {
    await expect(adapter().checkOrder(order())).rejects.toThrow(/^Tremendous has no order for this request with this API key\. Check the API key and KUDOS_TREMENDOUS_BASE_URL first; .*“Send to Tremendous again”/);
    fake.failNext(/^POST \/orders$/, "network", { afterHandling: true });
    await expect(adapter().placeOrder(order(), { providerRef: null })).rejects.toThrow(/Couldn't reach Tremendous/);
    await expect(adapter().checkOrder(order())).resolves.toMatchObject({ providerRef: fake.orders[0]!.id, giftCardCode: expect.any(String) });
    expect(fake.calls.at(-2)!.path).toBe("/orders/11111111-2222-4333-8444-555555555555");
  });

  it("a failed or canceled order is an error that keeps the order id", async () => {
    fake.newOrderStatus = "FAILED";
    const error = await adapter()
      .placeOrder(order(), { providerRef: null })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderOrderError);
    expect((error as ProviderOrderError).providerRef).toBe(fake.orders[0]!.id);
    expect((error as Error).message).toBe(
      `Tremendous marked order ${fake.orders[0]!.id} as failed, so no gift card was delivered. Tremendous won't take a second order for the same request: decline it (the points go back) so they can request it again, or turn Tremendous off and buy it by hand.`,
    );
    // Like the real API, a repeat with the same external_id answers with that same order.
    await expect(adapter().placeOrder(order(), { providerRef: null })).rejects.toThrow(/as failed/);
    expect(fake.orders).toHaveLength(1);
  });

  it("a completed order is never reported as a failure, even when its link can't be fetched", async () => {
    fake.newOrderStatus = "PENDING APPROVAL";
    await adapter().placeOrder(order(), { providerRef: null });
    const id = fake.orders[0]!.id;
    fake.setStatus(id, "EXECUTED");
    const pending = { provider: "tremendous" as const, providerRef: id, providerStatus: "pending" as const };
    for (const failure of [403, 429, 500, "timeout"] as const) {
      fake.failNext(/^POST \/rewards\/.+\/generate_link$/, failure);
      const checked = await adapter().checkOrder(order(pending));
      expect(checked).toMatchObject({ providerRef: id, giftCardCode: null, note: expect.stringMatching(/^Couldn't get the gift card link yet: .* Use “Send the link” to try again\.$/) });
      expect(checked.pending).toBeUndefined();
    }
    expect(fake.purchases).toBe(1);
  });

  it("a 'no such order' right after sending isn't proof that nothing was bought", async () => {
    const justSent = { provider: "tremendous" as const, providerStatus: "pending" as const, providerRef: null, providerUpdatedAt: new Date() };
    const error = (await adapter()
      .checkOrder(order(justSent))
      .catch((e: unknown) => e)) as ProviderOrderError;
    expect(error).toBeInstanceOf(ProviderOrderError);
    expect(error.uncertain).toBe(true);
    expect(error.message).toMatch(/doesn't show this order yet; it was sent moments ago/);
    const longAgo = { ...justSent, providerUpdatedAt: new Date(Date.now() - 3 * 60_000) };
    const definite = (await adapter()
      .checkOrder(order(longAgo))
      .catch((e: unknown) => e)) as ProviderOrderError;
    // F3 (review round 2): still not proof (another account or base URL may have it): uncertain.
    expect(definite.uncertain).toBe(true);
    expect(definite.message).toMatch(/has no order for this request with this API key/);
  });

  it("gets a fresh link for an order already completed (e.g. saving it was interrupted)", async () => {
    const placed = await adapter().placeOrder(order(), { providerRef: null });
    const { code } = await adapter().issueGiftCardCode(order({ status: "ordered", provider: "tremendous", providerRef: placed.providerRef, providerStatus: "placed" }), { code: null });
    expect(code).toMatch(/FAKELINK-/);
    expect(code).not.toBe(placed.giftCardCode);
    expect(fake.purchases).toBe(1);
    await expect(adapter().markShipped(order(), { trackingUrl: null })).rejects.toThrow(/sent as a link, not shipped/);
    await expect(adapter().markDelivered(order())).resolves.toBeUndefined();
  });
});

describe("errors are clear and never leak the key or a link", () => {
  const cases: [string, Parameters<FakeTremendous["failNext"]>[1], RegExp][] = [
    ["401", 401, /didn't accept the API key \(401\).*KUDOS_TREMENDOUS_API_KEY/],
    ["402", 402, /doesn't have enough funds to place the gift card order \(402\)\. Add funds, then retry/],
    ["422", { status: 422, body: { errors: { message: "Order failed: validation failure", payload: { reward: { products: "At least one valid product required" } } } } }, /rejected the request to place the gift card order \(422\)\. Tremendous said: “Order failed: validation failure; reward\.products: At least one valid product required”/],
    ["429", 429, /limiting how fast.*\(429\).*Retrying is safe/],
    ["500", 500, /server problem \(500\).*Retrying is safe/],
    ["503", 503, /server problem \(503\)/],
    ["timeout", "timeout", /didn't answer within 15 seconds.*may still have gone through.*Retrying is safe/],
    ["network", "network", /Couldn't reach Tremendous to place the gift card order \(network error\)/],
    ["garbage", "garbage", /answer we didn't understand/],
    ["links stripped", { status: 400, body: { errors: { message: "Bad value, see https://testflight.tremendous.com/rewards/redeem/SECRETLINK", payload: {} } } }, /Bad value, see \[link\]/],
    ["key scrubbed", { status: 400, body: { errors: { message: `bad header Bearer ${FAKE_KEY}`, payload: {} } } }, /bad header Bearer \[redacted\]/],
  ];

  it.each(cases)("%s", async (_name, failure, message) => {
    fake.failNext(/^POST \/orders$/, failure);
    const error = (await adapter()
      .placeOrder(order(), { providerRef: null })
      .catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(ProviderOrderError);
    expect(error.message).toMatch(message);
    expect(error.message).not.toContain(FAKE_KEY);
    expect(error.message).not.toMatch(/SECRETLINK|FAKELINK/);
    expect(error.stack ?? "").not.toContain(FAKE_KEY);
    expect(fake.purchases).toBe(0);
  });

  it("anything unexpected becomes a generic, safe message", async () => {
    const provider = new TremendousGiftCardProvider(TREMENDOUS_ON, async () => {
      throw Object.assign(new Error(`boom ${FAKE_KEY}`), { name: "WeirdError" });
    });
    await expect(provider.placeOrder(order(), { providerRef: null })).rejects.toThrow(/Couldn't reach Tremendous/);
    const broken = new TremendousGiftCardProvider(TREMENDOUS_ON, async () => new Response(JSON.stringify({ order: { id: "X1" } }), { status: 200 }));
    await expect(broken.placeOrder(order(), { providerRef: null })).rejects.toThrow(/answer we didn't understand/);
  });

  it("the client sends the key only in the Authorization header", async () => {
    const client = new TremendousClient({ apiKey: FAKE_KEY, fundingSourceId: FAKE_FUNDING_SOURCE, baseUrl: SANDBOX }, fake.fetch);
    await client.listProducts({ currency: "USD" });
    await client.listFundingSources();
    for (const call of fake.calls) {
      expect(call.authorization).toBe(`Bearer ${FAKE_KEY}`);
      expect(call.url).not.toContain(FAKE_KEY);
      expect(JSON.stringify(call.body)).not.toContain(FAKE_KEY);
    }
  });
});

describe("admin helpers", () => {
  it("searches USD products by exact id first, then by name", async () => {
    expect(await adapter().searchProducts("fakebooks01")).toEqual([{ id: "FAKEBOOKS01", name: "Example Books Card", category: "merchant_card", min: 10, max: 50 }]);
    const byName = await adapter().searchProducts("example");
    expect(byName.map((p) => p.id)).toEqual(["FAKECOFFEE1", "FAKEBOOKS01", "FAKEVISA001"]);
    expect(await adapter().searchProducts("  ")).toEqual([]);
    expect(fake.calls.map((c) => c.url)).toEqual([`${SANDBOX}/products?currency=USD`, `${SANDBOX}/products?currency=USD`]);
    expect(amountFits({ min: 10, max: 50 }, 2500)).toBe(true);
    expect(amountFits({ min: 10, max: 50 }, 5001)).toBe(false);
    expect(amountFits({ min: null, max: null }, 100)).toBe(true);
  });

  it("reads the configured funding source's balance with one GET", async () => {
    expect(await adapter().balance()).toEqual({ fundingSourceId: FAKE_FUNDING_SOURCE, method: "balance", amount: 99_975, currency: "USD" });
    expect(await adapter({ ...TREMENDOUS_ON, KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: "BALANCE" }).balance()).toMatchObject({ fundingSourceId: FAKE_FUNDING_SOURCE, amount: 99_975 });
    fake.fundingSources[0]!.meta = { available_cents: 1234 };
    expect(await adapter().balance()).toMatchObject({ amount: 12.34, currency: "USD" });
    await expect(adapter({ ...TREMENDOUS_ON, KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: "MISSING001" }).balance()).rejects.toThrow(/doesn't list the funding source/);
    expect(fake.calls.every((c) => c.method === "GET" && c.path === "/funding_sources")).toBe(true);
  });
});

describe("F23: the API key only goes to Tremendous's own hosts", () => {
  const base = { KUDOS_TREMENDOUS_API_KEY: FAKE_KEY, KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: FAKE_FUNDING_SOURCE };

  it("the sandbox and production URLs are allowed", () => {
    expect(tremendousConfig({ ...base }).ok).toBe(true);
    expect(tremendousConfig({ ...base, KUDOS_TREMENDOUS_BASE_URL: TREMENDOUS_SANDBOX_URL }).ok).toBe(true);
    expect(tremendousConfig({ ...base, KUDOS_TREMENDOUS_BASE_URL: TREMENDOUS_PRODUCTION_URL }).ok).toBe(true);
  });

  it.each(["https://tremendous.example.com/api/v2", "https://api.tremendous.com.evil.example/api/v2", "https://testflight.tremendous.co/api/v2"])(
    "any other host (%s) is refused before any HTTP call, without printing the key",
    (url) => {
      const result = tremendousConfig({ ...base, KUDOS_TREMENDOUS_BASE_URL: url });
      expect(result).toEqual({ ok: false, problems: [expect.stringMatching(/must be the Tremendous sandbox or production API/)] });
      expect(JSON.stringify(result)).not.toContain(FAKE_KEY);
    },
  );

  it("another host works only with KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST=1, and still only over https", () => {
    expect(tremendousConfig({ ...base, KUDOS_TREMENDOUS_BASE_URL: "https://proxy.example.com/api/v2", KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST: "1" }).ok).toBe(true);
    expect(tremendousConfig({ ...base, KUDOS_TREMENDOUS_BASE_URL: "https://proxy.example.com/api/v2", KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST: "true" }).ok).toBe(false);
    expect(tremendousConfig({ ...base, KUDOS_TREMENDOUS_BASE_URL: "http://proxy.example.com/api/v2", KUDOS_TREMENDOUS_ALLOW_CUSTOM_HOST: "1" }).ok).toBe(false);
  });
});
