/**
 * An in-memory stand-in for the Tremendous API, used as `fetch` in tests (no network). It
 * behaves like the real one where Kudos depends on it: one order per external_id (a repeat with
 * the same payload answers 201 with the original order, a repeat with a different payload 409),
 * reward links only in the POST /orders response, fresh links from generate_link, and orders
 * that can wait for approval. Everything here is fake: ids, links, products and money.
 */
import type { FetchLike } from "@/lib/fulfillment/tremendous/client";

export const FAKE_KEY = "test-key-not-real";
export const FAKE_FUNDING_SOURCE = "FAKEFUND01";
export const SANDBOX = "https://testflight.tremendous.com/api/v2";

export interface FakeCall {
  method: string;
  url: string;
  path: string;
  authorization: string | null;
  body: Record<string, unknown> | null;
}

interface StoredOrder {
  id: string;
  externalId: string;
  status: string;
  payload: string;
  reward: { id: string; denomination: number; currency: string; method: string };
}

type Failure = number | "timeout" | "network" | "garbage" | { status: number; body: unknown };

export interface FakeProduct {
  id: string;
  name: string;
  description: string;
  category: string;
  subcategory?: string;
  disclosure: string;
  currency_codes: string[];
  countries: { abbr: string }[];
  skus: { min: number; max: number; currency_code: string }[];
  images: { src: string; type: "card" | "logo"; content_type: string | null }[];
}

export class FakeTremendous {
  readonly calls: FakeCall[] = [];
  readonly orders: StoredOrder[] = [];
  /** Status new orders get (e.g. "PENDING APPROVAL" when the account needs approvals). */
  newOrderStatus = "EXECUTED";
  /** Failures to answer with, in order, before behaving normally again. */
  readonly failures: { match: RegExp; failure: Failure; afterHandling?: boolean }[] = [];
  /** Shaped like GET /products (fake names, generic placeholder image URLs that are never fetched). */
  products: FakeProduct[] = [
    {
      id: "FAKECOFFEE1",
      name: "Example Coffee eGift",
      description: "<p>Good for <strong>coffee &amp; pastries</strong> at any example café.</p>",
      category: "merchant_card",
      subcategory: "food_and_drink",
      disclosure: "<p>Example terms.</p>",
      currency_codes: ["USD"],
      countries: [{ abbr: "US" }],
      skus: [{ min: 5, max: 100, currency_code: "USD" }],
      images: [
        { src: "https://images.example.com/fake/coffee-card.png", type: "card", content_type: "image/png" },
        { src: "https://images.example.com/fake/coffee-logo.png", type: "logo", content_type: "image/png" },
      ],
    },
    {
      id: "FAKEBOOKS01",
      name: "Example Books Card",
      description: "Books from an example shop.",
      category: "merchant_card",
      subcategory: "entertainment",
      disclosure: "",
      currency_codes: ["USD"],
      countries: [{ abbr: "US" }],
      skus: [{ min: 10, max: 50, currency_code: "USD" }],
      images: [{ src: "https://images.example.com/fake/books-card.png", type: "card", content_type: "image/png" }],
    },
    {
      id: "FAKEVISA001",
      name: "Example Prepaid Card",
      description: "A prepaid card that works anywhere (an example).",
      category: "visa_card",
      disclosure: "",
      currency_codes: ["USD"],
      countries: [{ abbr: "US" }],
      skus: [{ min: 1, max: 2000, currency_code: "USD" }],
      images: [],
    },
  ];
  fundingSources: { id: string; method: string; meta: Record<string, unknown> }[] = [
    { id: FAKE_FUNDING_SOURCE, method: "balance", meta: { available_amount: 99_975, available_cents: 9_997_500, currency_code: "USD" } },
    { id: "FAKECARD01", method: "credit_card", meta: {} },
  ];
  private counter = 0;

  constructor(readonly baseUrl: string = SANDBOX) {}

  /** Orders that actually spent (fake) money: executed ones. */
  get purchases(): number {
    return this.orders.filter((o) => o.status === "EXECUTED").length;
  }

  /** Answer the next request matching `match` (method + path, e.g. /POST \/orders$/) with a failure. */
  failNext(match: RegExp, failure: Failure, options: { afterHandling?: boolean } = {}) {
    this.failures.push({ match, failure, afterHandling: options.afterHandling });
  }

  /** What an admin does in the Tremendous dashboard. */
  setStatus(orderId: string, status: string) {
    this.orders.find((o) => o.id === orderId)!.status = status;
  }

  private nextId(prefix: string) {
    this.counter += 1;
    return `${prefix}${String(this.counter).padStart(6, "0")}`;
  }

  private link(rewardId: string) {
    return `${this.baseUrl.replace(/\/api\/v2$/, "")}/rewards/redeem/FAKELINK-${rewardId}-${this.nextId("L")}`;
  }

  private orderJson(o: StoredOrder, withLink: boolean) {
    const delivered = o.status === "EXECUTED";
    return {
      id: o.id,
      external_id: o.externalId,
      status: o.status,
      rewards: [
        {
          id: o.reward.id,
          order_id: o.id,
          value: { denomination: o.reward.denomination, currency_code: o.reward.currency },
          delivery: {
            method: o.reward.method,
            status: delivered ? "SUCCEEDED" : "PENDING",
            ...(withLink && delivered && o.reward.method === "LINK" ? { link: this.link(o.reward.id) } : {}),
          },
        },
      ],
    };
  }

  readonly fetch: FetchLike = async (url, init) => {
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    if (!url.startsWith(this.baseUrl)) throw new Error(`fake Tremendous: unexpected host for ${url}`);
    const full = new URL(url);
    const path = full.pathname.replace(new URL(this.baseUrl).pathname, "");
    this.calls.push({ method, url, path, authorization: headers.get("authorization"), body });

    const failureIndex = this.failures.findIndex((f) => f.match.test(`${method} ${path}`));
    const failure = failureIndex >= 0 ? this.failures.splice(failureIndex, 1)[0]! : null;
    if (failure && !failure.afterHandling) return this.fail(failure.failure);
    const response = this.handle(method, path, full.searchParams, body, headers);
    if (failure?.afterHandling) return this.fail(failure.failure);
    return response;
  };

  private fail(failure: Failure): Response {
    if (failure === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (failure === "network") throw new TypeError("fetch failed");
    if (failure === "garbage") return new Response("<html>oops</html>", { status: 200 });
    if (typeof failure === "number") {
      return Response.json({ status: failure, errors: { message: `fake error ${failure}`, payload: {} } }, { status: failure });
    }
    return Response.json(failure.body, { status: failure.status });
  }

  private handle(method: string, path: string, query: URLSearchParams, body: Record<string, unknown> | null, headers: Headers): Response {
    if (headers.get("authorization") !== `Bearer ${FAKE_KEY}`) {
      return Response.json({ status: 401, errors: { message: "Invalid API key", payload: {} } }, { status: 401 });
    }
    if (method === "POST" && path === "/orders") return this.createOrder(body!);
    const order = /^\/orders\/([^/]+)$/.exec(path);
    if (method === "GET" && order) {
      const key = decodeURIComponent(order[1]!);
      const found = this.orders.filter((o) => o.id === key || o.externalId === key).at(-1);
      if (!found) return Response.json({ status: 404, errors: { message: "Order not found", payload: {} } }, { status: 404 });
      return Response.json({ order: this.orderJson(found, false) });
    }
    const link = /^\/rewards\/([^/]+)\/generate_link$/.exec(path);
    if (method === "POST" && link) {
      const found = this.orders.find((o) => o.reward.id === link[1]);
      if (!found) return Response.json({ status: 404, errors: { message: "Reward not found", payload: {} } }, { status: 404 });
      if (found.reward.method !== "LINK") return Response.json({ status: 403, errors: { message: "Not a link reward", payload: {} } }, { status: 403 });
      return Response.json({ reward: { id: found.reward.id, link: this.link(found.reward.id) } });
    }
    if (method === "GET" && path === "/products") {
      const currency = query.get("currency");
      return Response.json({ products: this.products.filter((p) => !currency || p.currency_codes.includes(currency)) });
    }
    if (method === "GET" && path === "/funding_sources") return Response.json({ funding_sources: this.fundingSources });
    return Response.json({ status: 404, errors: { message: "No route", payload: {} } }, { status: 404 });
  }

  private createOrder(body: Record<string, unknown>): Response {
    const externalId = body.external_id as string;
    const reward = body.reward as { products: string[]; value: { denomination: number; currency_code: string }; delivery: { method: string } };
    const payload = JSON.stringify(body);
    // Like the real API: every later request with the same external_id answers with the first order.
    const existing = this.orders.find((o) => o.externalId === externalId);
    if (existing) {
      // The docs don't promise the link in a replay, so the fake leaves it out (the worst case).
      if (existing.payload === payload) return Response.json({ order: this.orderJson(existing, false) }, { status: 201 });
      return Response.json(
        { status: 409, errors: { message: `An order with this external_id already exists (${existing.id}); reward.products differs`, payload: {} } },
        { status: 409 },
      );
    }
    if (!this.products.some((p) => p.id === reward.products[0])) {
      return Response.json(
        { status: 422, errors: { message: "Order failed: validation failure", payload: { reward: { products: "At least one valid product required" } } } },
        { status: 422 },
      );
    }
    const stored: StoredOrder = {
      id: this.nextId("ORD"),
      externalId,
      status: this.newOrderStatus,
      payload,
      reward: { id: this.nextId("RWD"), denomination: reward.value.denomination, currency: reward.value.currency_code, method: reward.delivery.method },
    };
    this.orders.push(stored);
    return Response.json({ order: this.orderJson(stored, true) }, { status: 200 });
  }
}

/** Env with Tremendous turned on against the fake sandbox. */
export const TREMENDOUS_ON = {
  KUDOS_TREMENDOUS_ENABLED: "1",
  KUDOS_TREMENDOUS_API_KEY: FAKE_KEY,
  KUDOS_TREMENDOUS_FUNDING_SOURCE_ID: FAKE_FUNDING_SOURCE,
} as const;
