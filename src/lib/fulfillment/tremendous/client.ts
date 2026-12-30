/**
 * A small client for the Tremendous REST API (v2), covering only what Kudos uses:
 *
 *   POST /orders                        buy one reward, LINK delivery, idempotent by external_id
 *   GET  /orders/{id or external_id}    re-read an order (e.g. one waiting for approval)
 *   POST /rewards/{id}/generate_link    a fresh link for a reward (GET responses omit links)
 *   GET  /products                      the catalogue, for mapping a gift-card amount
 *   GET  /funding_sources               the account balance
 *
 * Every error is turned into a TremendousApiError whose message is safe to show an admin: the
 * status, what to do next and Tremendous's own short explanation (links stripped). The API key
 * is only ever sent in the Authorization header; it's never part of a message, and nothing here
 * logs request or response bodies (a successful order response contains the reward link).
 */
import type { TremendousConfig } from "./config";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface TremendousReward {
  id: string;
  order_id?: string;
  value?: { denomination?: number; currency_code?: string };
  delivery?: { method?: string; status?: string; link?: string };
}

export interface TremendousOrder {
  id: string;
  external_id?: string | null;
  /** CANCELED, OPEN, EXECUTED, FAILED, PENDING APPROVAL, PENDING INTERNAL PAYMENT APPROVAL, PENDING SETTLEMENT */
  status: string;
  rewards?: TremendousReward[];
}

/** One catalogue product, as GET /products describes it (fields we don't use are left out). */
export interface TremendousProduct {
  id: string;
  name: string;
  /** Detailed description; may contain HTML. */
  description?: string;
  /** merchant_card, visa_card, charity, paypal, venmo, ach, … */
  category?: string;
  /** For merchant cards: food_and_drink, fashion, electronics, … */
  subcategory?: string;
  currency_codes?: string[];
  /** Allowed denominations: each band runs from min to max, in currency_code. */
  skus?: { min?: number; max?: number; currency_code?: string }[];
  countries?: { abbr?: string }[];
  images?: { src?: string; type?: string; content_type?: string | null }[];
}

export interface TremendousFundingSource {
  id: string;
  /** balance, bank_account, credit_card, invoice */
  method: string;
  status?: string;
  meta?: { available_amount?: number; available_cents?: number; currency_code?: string };
}

export interface NewTremendousOrder {
  /** The Kudos redemption id: a retry with the same id never buys twice. */
  externalId: string;
  productId: string;
  /** Face value in whole currency units (25 = $25). */
  denomination: number;
  currencyCode: string;
  recipient: { name: string; email: string | null };
}

export type TremendousErrorKind = "timeout" | "network" | "http" | "response";

export class TremendousApiError extends Error {
  constructor(
    message: string,
    readonly kind: TremendousErrorKind,
    /** HTTP status, when Tremendous answered. */
    readonly status: number | null,
  ) {
    super(message);
    this.name = "TremendousApiError";
  }
}

/** Default time to wait for Tremendous before giving up on one request. */
export const TREMENDOUS_TIMEOUT_MS = 15_000;

const RETRY_IS_SAFE = "Retrying is safe: it reuses the same Tremendous order, so nothing is bought twice.";

/** Tremendous's explanation, flattened and shortened, with any links removed. */
function vendorDetail(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const errors = (body as { errors?: { message?: unknown; payload?: unknown } }).errors;
  const parts: string[] = [];
  if (typeof errors?.message === "string") parts.push(errors.message);
  const leaves: string[] = [];
  const walk = (value: unknown, path: string) => {
    if (leaves.length >= 3) return;
    if (typeof value === "string") leaves.push(path ? `${path}: ${value}` : value);
    else if (Array.isArray(value)) value.forEach((v) => walk(v, path));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k);
  };
  walk(errors?.payload, "");
  parts.push(...leaves);
  return parts
    .join("; ")
    .replace(/https?:\/\/\S+/g, "[link]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

function httpError(status: number, body: unknown, what: string): TremendousApiError {
  const detail = vendorDetail(body);
  const said = detail ? ` Tremendous said: “${detail}”` : "";
  let message: string;
  if (status === 401) message = `Tremendous didn't accept the API key (401) while trying to ${what}. Check KUDOS_TREMENDOUS_API_KEY in Vercel.`;
  else if (status === 402) message = `The Tremendous account doesn't have enough funds to ${what} (402). Add funds, then retry.${said}`;
  else if (status === 403) message = `Tremendous refused to ${what} (403).${said}`;
  else if (status === 404) message = `Tremendous couldn't find what we asked for while trying to ${what} (404).${said}`;
  else if (status === 429) message = `Tremendous is limiting how fast we can call it (429). Wait a minute, then retry. ${RETRY_IS_SAFE}`;
  else if (status >= 500) message = `Tremendous had a server problem (${status}) while trying to ${what}. Try again in a few minutes. ${RETRY_IS_SAFE}`;
  else message = `Tremendous rejected the request to ${what} (${status}).${said}`;
  return new TremendousApiError(message, "http", status);
}

export class TremendousClient {
  constructor(
    private readonly config: TremendousConfig,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
    private readonly timeoutMs: number = TREMENDOUS_TIMEOUT_MS,
  ) {}

  /** One HTTP call. Returns the status and parsed JSON; throws only on timeouts and network errors. */
  private async call(method: "GET" | "POST", path: string, what: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: "no-store",
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new TremendousApiError(
          `Tremendous didn't answer within ${Math.round(this.timeoutMs / 1000)} seconds while trying to ${what}. It may still have gone through. ${RETRY_IS_SAFE}`,
          "timeout",
          null,
        );
      }
      throw new TremendousApiError(`Couldn't reach Tremendous to ${what} (network error). ${RETRY_IS_SAFE}`, "network", null);
    }
    let json: unknown = null;
    try {
      const text = await response.text();
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, json };
  }

  /** An HTTP error to throw, with the key scrubbed in case Tremendous ever echoed it back. */
  private fail(status: number, json: unknown, what: string): TremendousApiError {
    const error = httpError(status, json, what);
    if (this.config.apiKey && error.message.includes(this.config.apiKey)) error.message = error.message.split(this.config.apiKey).join("[redacted]");
    return error;
  }

  private async read<T>(method: "GET" | "POST", path: string, what: string, pick: (json: unknown) => T | undefined, body?: unknown): Promise<T> {
    const { status, json } = await this.call(method, path, what, body);
    if (status < 200 || status >= 300) throw this.fail(status, json, what);
    const value = pick(json);
    if (value === undefined) throw new TremendousApiError(`Tremendous sent an answer we didn't understand while trying to ${what} (${status}).`, "response", status);
    return value;
  }

  /**
   * Buys one reward with LINK delivery (Tremendous doesn't email anyone; Kudos sends the link).
   * Idempotent: Tremendous answers a repeat of the same external_id with the existing order
   * (201), and a repeat with different details with 409, in which case we load and reuse the
   * existing order by its external_id. Either way only one order exists for a redemption.
   */
  async createOrder(input: NewTremendousOrder): Promise<{ order: TremendousOrder; reused: boolean }> {
    const what = "place the gift card order";
    const body = {
      external_id: input.externalId,
      payment: { funding_source_id: this.config.fundingSourceId },
      reward: {
        products: [input.productId],
        value: { denomination: input.denomination, currency_code: input.currencyCode },
        recipient: { name: input.recipient.name, ...(input.recipient.email ? { email: input.recipient.email } : {}) },
        delivery: { method: "LINK" },
      },
    };
    const { status, json } = await this.call("POST", "/orders", what, body);
    if (status === 409) return { order: await this.getOrder(input.externalId), reused: true };
    if (status < 200 || status >= 300) throw this.fail(status, json, what);
    const order = pickOrder(json);
    if (!order) throw new TremendousApiError(`Tremendous sent an answer we didn't understand while trying to ${what} (${status}).`, "response", status);
    return { order, reused: status === 201 };
  }

  /** An order by its Tremendous id, or by our external_id (the redemption id). */
  async getOrder(idOrExternalId: string): Promise<TremendousOrder> {
    return this.read("GET", `/orders/${encodeURIComponent(idOrExternalId)}`, "look up the order", pickOrder);
  }

  /** A new link for a LINK reward (earlier links keep working). */
  async generateRewardLink(rewardId: string): Promise<string> {
    return this.read("POST", `/rewards/${encodeURIComponent(rewardId)}/generate_link`, "get the gift card link", (json) => {
      const link = (json as { reward?: { link?: unknown } } | null)?.reward?.link;
      return typeof link === "string" && link ? link : undefined;
    });
  }

  /** The catalogue, optionally narrowed by Tremendous (each filter takes a comma-separated list). */
  async listProducts(query: { currency?: string; country?: string; subcategory?: string; ids?: string[] } = {}): Promise<TremendousProduct[]> {
    const params = new URLSearchParams();
    if (query.ids?.length) params.set("id", query.ids.join(","));
    if (query.country) params.set("country", query.country);
    if (query.currency) params.set("currency", query.currency);
    if (query.subcategory) params.set("subcategory", query.subcategory);
    const qs = params.size > 0 ? `?${params}` : "";
    return this.read("GET", `/products${qs}`, "list products", (json) => {
      const products = (json as { products?: unknown } | null)?.products;
      return Array.isArray(products) ? products.filter(isProduct) : undefined;
    });
  }

  async listFundingSources(): Promise<TremendousFundingSource[]> {
    return this.read("GET", "/funding_sources", "read the balance", (json) => {
      const sources = (json as { funding_sources?: unknown } | null)?.funding_sources;
      return Array.isArray(sources) ? (sources.filter((s) => s && typeof s.id === "string") as TremendousFundingSource[]) : undefined;
    });
  }
}

function pickOrder(json: unknown): TremendousOrder | undefined {
  const order = (json as { order?: Partial<TremendousOrder> } | null)?.order;
  if (!order || typeof order.id !== "string" || typeof order.status !== "string") return undefined;
  return order as TremendousOrder;
}

function isProduct(p: unknown): p is TremendousProduct {
  return Boolean(p) && typeof (p as TremendousProduct).id === "string" && typeof (p as TremendousProduct).name === "string";
}
