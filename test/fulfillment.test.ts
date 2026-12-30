import { TOKEN } from "./delivery";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { fulfil, type FulfilInput } from "@/lib/fulfillment/fulfil";
import { ManualProvider } from "@/lib/fulfillment/manual";
import { ProviderDisabledError, ProviderNotImplementedError, type FulfillmentOrder } from "@/lib/fulfillment/provider";
import { providerEnv, providerFor, providerForRedemption, providerStatuses } from "@/lib/fulfillment/registry";
import { PrintfulProvider } from "@/lib/fulfillment/stubs";
import { TremendousGiftCardProvider } from "@/lib/fulfillment/tremendous/provider";
import { buildFakeData } from "@/lib/seed/fake-data";

const root = path.resolve(import.meta.dirname, "..");
const PROVIDER_ENV = [
  "KUDOS_TREMENDOUS_ENABLED",
  "KUDOS_TREMENDOUS_API_KEY",
  "KUDOS_TREMENDOUS_FUNDING_SOURCE_ID",
  "KUDOS_TREMENDOUS_BASE_URL",
  "KUDOS_PRINTFUL_ENABLED",
  "KUDOS_PRINTFUL_API_KEY",
  "KUDOS_PRINTFUL_STORE_ID",
];
const OFF = {};
const stubMethods = ["placeOrder", "markShipped", "issueGiftCardCode", "markDelivered"] as const;

let store: MemoryStore;
let fetchSpy: ReturnType<typeof vi.fn>;
const byStatus = (status: string) => store.redemptions.find((r) => r.status === status)!;
const step = (redemptionId: string, to: FulfilInput["to"], extra: Partial<FulfilInput> = {}): FulfilInput => ({
  redemptionId,
  to,
  actor: "admin@example.com",
  note: null,
  trackingUrl: null,
  giftCardCode: null,
  providerRef: null,
  ...extra,
});

beforeEach(() => {
  store = MemoryStore.fromFakeData(buildFakeData());
  fetchSpy = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchSpy);
  for (const name of PROVIDER_ENV) vi.stubEnv(name, "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("with every provider flag off (the default)", () => {
  it("every prize type is fulfilled manually", () => {
    for (const type of ["custom", "gift_card", "apparel", "donation"] as const) {
      expect(providerFor({ type }, OFF)).toBeInstanceOf(ManualProvider);
      expect(providerFor({ type })).toBeInstanceOf(ManualProvider);
    }
    expect(providerEnv()).toEqual(Object.fromEntries(PROVIDER_ENV.map((n) => [n, ""])));
  });

  it("a full gift-card and apparel fulfillment never touches the stubs or the network", async () => {
    const spies = [TremendousGiftCardProvider, PrintfulProvider].flatMap((cls) => stubMethods.map((m) => vi.spyOn(cls.prototype, m)));

    const card = byStatus("approved"); // team lunch (custom)
    await fulfil(store, step(card.id, "ordered", { providerRef: "RECEIPT-9" }));
    await fulfil(store, step(card.id, "delivered"));

    const gift = byStatus("ordered"); // coffee gift card
    await fulfil(store, step(gift.id, "shipped", { giftCardCode: "TEST-CODE-3333" }));
    await fulfil(store, step(gift.id, "delivered"));

    const shirt = store.redemptions.find((r) => r.status === "requested" && r.variantId)!;
    await fulfil(store, step(shirt.id, "approved"));
    // A shirt is bought and shipped from the Order queue, by hand.
    await expect(fulfil(store, step(shirt.id, "ordered"))).rejects.toThrow(/Claim it in the Order queue/);
    const order = { kind: "request" as const, id: shirt.id, actor: "admin@example.com" };
    await store.claimOrder({ ...order, actorPersonId: null });
    await store.recordPurchase({ ...order, retailer: "Shirt Shop", orderNumber: "S-1", actualPaidCents: 100, overPriceOk: false, token: TOKEN(1) });
    await store.shipOrder({ ...order, carrier: "Other", trackingNumber: null, trackingUrl: "https://tracking.example.com/Z" });

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(store.redemptions.find((r) => r.id === card.id)).toMatchObject({ status: "delivered", providerRef: "RECEIPT-9", provider: "manual" });
    expect(await store.getGiftCardCode(gift.id)).toBe("TEST-CODE-3333");
    expect(store.redemptions.find((r) => r.id === shirt.id)!.trackingUrl).toBe("https://tracking.example.com/Z");
  });

  it("calling a stub directly is a clear 'turned off' error, with no network call", async () => {
    const order = {} as FulfillmentOrder;
    for (const stub of [new TremendousGiftCardProvider(OFF), new PrintfulProvider(OFF)]) {
      expect(stub.isEnabled()).toBe(false);
      for (const method of stubMethods) {
        const call = (stub[method] as (o: FulfillmentOrder, i: object) => Promise<unknown>).bind(stub);
        await expect(call(order, {})).rejects.toBeInstanceOf(ProviderDisabledError);
      }
    }
    await expect(new TremendousGiftCardProvider(OFF).issueGiftCardCode(order, { code: null })).rejects.toThrow(
      'The tremendous provider is turned off (KUDOS_TREMENDOUS_ENABLED is not "1"), so nothing was ordered. Fulfill this one manually.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reports status for the admin panel without exposing values", () => {
    const statuses = providerStatuses({ KUDOS_PRINTFUL_API_KEY: "test-value-not-a-key" });
    expect(statuses.map((s) => [s.id, s.enabled])).toEqual([
      ["manual", true],
      ["tremendous", false],
      ["printful", false],
    ]);
    expect(statuses[2]!.configured).toEqual({ KUDOS_PRINTFUL_API_KEY: true, KUDOS_PRINTFUL_STORE_ID: false });
    expect(JSON.stringify(statuses)).not.toContain("test-value-not-a-key");
  });
});

describe("with a flag turned on", () => {
  it("routes only that prize type to its adapter; everything else stays manual", () => {
    const env = { KUDOS_TREMENDOUS_ENABLED: "1" };
    expect(providerFor({ type: "gift_card" }, env)).toBeInstanceOf(TremendousGiftCardProvider);
    for (const type of ["custom", "apparel", "donation"] as const) expect(providerFor({ type }, env)).toBeInstanceOf(ManualProvider);
    // F24: the Printful flag is ignored until a real adapter exists (apparel stays manual).
    expect(providerFor({ type: "apparel" }, { KUDOS_PRINTFUL_ENABLED: "1" })).toBeInstanceOf(ManualProvider);
    expect(providerFor({ type: "gift_card" }, { KUDOS_PRINTFUL_ENABLED: "1" })).toBeInstanceOf(ManualProvider);
  });

  it("a gift card ordered by hand stays manual after Tremendous is turned on (no HTTP)", async () => {
    const env = { KUDOS_TREMENDOUS_ENABLED: "1" };
    const gift = byStatus("ordered");
    expect(providerForRedemption({ type: "gift_card" }, gift, env)).toBeInstanceOf(ManualProvider);
    await fulfil(store, step(gift.id, "shipped", { giftCardCode: "TEST-CODE-4444" }), env);
    expect(await store.getGiftCardCode(gift.id)).toBe("TEST-CODE-4444");
    expect(store.redemptions.find((r) => r.id === gift.id)).toMatchObject({ status: "shipped", provider: "manual", providerStatus: null });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Tremendous turned on without its settings refuses clearly, records why, and spends nothing (no HTTP)", async () => {
    const env = { KUDOS_TREMENDOUS_ENABLED: "1" };
    const approved = store.redemptions.find((r) => r.denominationId && (r.status === "requested" || r.status === "approved"))!;
    if (approved.status === "requested") await fulfil(store, step(approved.id, "approved"));
    const ledger = store.ledger.length;
    await expect(fulfil(store, step(approved.id, "ordered"), env)).rejects.toThrow(/Tremendous is turned on but not set up: KUDOS_TREMENDOUS_API_KEY is empty/);
    expect(store.ledger).toHaveLength(ledger);
    expect(store.redemptions.find((r) => r.id === approved.id)).toMatchObject({ status: "approved", provider: "tremendous", providerStatus: "failed" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("F24: with KUDOS_PRINTFUL_ENABLED=1 apparel's later steps still go by hand (the stub is never reached)", async () => {
    const shirt = store.redemptions.find((r) => r.variantId && r.status === "ordered") ?? store.redemptions.find((r) => r.variantId && r.status === "shipped")!;
    const env = { KUDOS_PRINTFUL_ENABLED: "1" };
    expect(providerForRedemption({ type: "apparel" }, shirt, env)).toBeInstanceOf(ManualProvider);
    const to = shirt.status === "ordered" ? "shipped" : "delivered";
    await fulfil(store, step(shirt.id, to, { trackingUrl: "https://tracking.example.com/Q" }), env);
    expect(store.redemptions.find((r) => r.id === shirt.id)!.status).toBe(to);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("F24: with KUDOS_PRINTFUL_ENABLED=1 an apparel order still goes through the Order queue, never the stub", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const shirt = store.redemptions.find((r) => r.status === "requested" && r.variantId)!;
    await fulfil(store, step(shirt.id, "approved"), { KUDOS_PRINTFUL_ENABLED: "1" });
    const spends = store.ledger.filter((e) => e.kind === "spend").length;
    await expect(fulfil(store, step(shirt.id, "ordered", { providerRef: "PRINT-SHOP-1" }), { KUDOS_PRINTFUL_ENABLED: "1" })).rejects.toThrow(/Claim it in the Order queue/);
    expect(store.redemptions.find((r) => r.id === shirt.id)).toMatchObject({ status: "approved", provider: "manual", providerStatus: null });
    expect(store.ledger.filter((e) => e.kind === "spend")).toHaveLength(spends);
    expect(fetchSpy).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("the Printful stub itself still refuses everything and makes no HTTP calls", async () => {
    const stub = new PrintfulProvider({ KUDOS_PRINTFUL_ENABLED: "1" });
    const shirt = store.redemptions.find((r) => r.variantId)!;
    const order = { redemption: shirt, prize: store.prizes.find((p) => p.id === shirt.prizeId)!, person: store.people[0]! };
    await expect(stub.placeOrder(order, { providerRef: null })).rejects.toBeInstanceOf(ProviderNotImplementedError);
    await expect(stub.markShipped(order, { trackingUrl: null })).rejects.toThrow(/stub in this phase: no order was placed/);
    await expect(new PrintfulProvider({}).placeOrder(order, { providerRef: null })).rejects.toBeInstanceOf(ProviderDisabledError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("gift cards are delivered by sending the code", () => {
  it("can't go from ordered straight to delivered", async () => {
    const gift = byStatus("ordered");
    await expect(fulfil(store, step(gift.id, "delivered"))).rejects.toThrow(/Send the gift card code first/);
    expect(store.redemptions.find((r) => r.id === gift.id)!.status).toBe("ordered");
    await fulfil(store, step(gift.id, "shipped", { giftCardCode: "TEST-CODE-5555" }));
    // A code typed at "delivered" is ignored: the code was already sent.
    await fulfil(store, step(gift.id, "delivered", { giftCardCode: "TEST-CODE-6666" }));
    expect(await store.getGiftCardCode(gift.id)).toBe("TEST-CODE-5555");
  });
});

describe("manual provider", () => {
  it("passes through what the admin pasted, and needs a code for gift cards", async () => {
    const manual = new ManualProvider();
    const order = {} as FulfillmentOrder;
    expect(await manual.placeOrder(order, { providerRef: " R-1 " })).toEqual({ providerRef: "R-1" });
    expect(await manual.markShipped(order, { trackingUrl: null })).toEqual({ trackingUrl: null });
    expect(await manual.issueGiftCardCode(order, { code: " ABC " })).toEqual({ code: "ABC" });
    await expect(manual.issueGiftCardCode(order, { code: "  " })).rejects.toThrow(/Paste the gift card code/);
    const gift = byStatus("ordered");
    await expect(fulfil(store, step(gift.id, "shipped"))).rejects.toThrow(/Paste the gift card code/);
    expect(store.redemptions.find((r) => r.id === gift.id)!.status).toBe("ordered");
  });
});

describe("provider env names are documented", () => {
  const envExample = readFileSync(path.join(root, ".env.example"), "utf8");
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  const registry = readFileSync(path.join(root, "src/lib/fulfillment/registry.ts"), "utf8");

  it.each(PROVIDER_ENV)("%s is in the README, in .env.example (empty) and read by the registry", (name) => {
    expect(readme).toContain(`\`${name}\``);
    expect(envExample).toMatch(new RegExp(`^${name}=$`, "m"));
    expect(registry).toContain(`process.env.${name}`);
  });

  it("the stubs hold no keys and make no HTTP calls", () => {
    const stubs = readFileSync(path.join(root, "src/lib/fulfillment/stubs.ts"), "utf8");
    expect(stubs).not.toMatch(/fetch\(|https?:\/\/|XMLHttpRequest|axios/);
  });
});

describe("F24: the ignored Printful flag is logged once", () => {
  it("says so the first time apparel is routed with the flag on, then stays quiet", async () => {
    vi.resetModules();
    const { providerFor: fresh } = await import("@/lib/fulfillment/registry");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fresh({ type: "apparel" }, { KUDOS_PRINTFUL_ENABLED: "1" });
    fresh({ type: "apparel" }, { KUDOS_PRINTFUL_ENABLED: "1" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/KUDOS_PRINTFUL_ENABLED is set, but the Printful adapter is a stub .* apparel stays manual/);
    warn.mockRestore();
  });
});
