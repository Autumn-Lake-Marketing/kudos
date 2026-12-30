/**
 * The public order status page's private link (/track/<token>): 32 random bytes, never an order's id.
 * The token is kept in kudos_status_links (server only) so every DM of an order carries the same one;
 * the page looks it up by its SHA-256. It ends 90 days after delivery.
 */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { appLink } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import type { OrderKind, PublicOrderStatus } from "@/lib/domain/types";
import { isPrivateAmazonLink } from "./amazon";
import { trackingLink, trackingLinkLabel } from "./tracking";

export const STATUS_LINK_DAYS = 90;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const newStatusToken = () => randomBytes(32).toString("base64url");
export const hashStatusToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

/** The link to share. Without NEXT_PUBLIC_SITE_URL there's no address to give, so none. */
export const statusUrl = (token: string | null | undefined) => (token ? appLink(`/track/${token}`) : null);

/**
 * An order's status link: the one it has, or a new one (made once, for orders from before links
 * too). `replace`: the old one stops working. Null while it isn't ordered yet, or 90 days after it was
 * delivered. `personId`: only if the order is that person's (leave it out after an admin check).
 */
export async function orderStatusUrl(store: KudosStore, order: { kind: OrderKind; id: string }, options: { replace?: boolean; personId?: string } = {}): Promise<string | null> {
  return statusUrl(await store.statusLink({ ...order, token: newStatusToken(), replace: options.replace ?? false, personId: options.personId ?? null }));
}

/** Exactly what the public page shows; nothing else of the order reaches it. */
export interface StatusPage {
  firstName: string;
  item: string;
  stages: { label: "Ordered" | "Shipped" | "Delivered"; at: Date | null; done: boolean }[];
  tracking: { url: string; label: string } | null;
}

export function statusPageOf(s: PublicOrderStatus): StatusPage {
  const shipped = s.shippedAt !== null || s.deliveredAt !== null;
  // Anyone can open this page, so a private order page never gets on it, whatever was saved.
  const saved = s.trackingUrl && !isPrivateAmazonLink(s.trackingUrl) ? s.trackingUrl : null;
  const url = shipped ? trackingLink({ ...s, trackingUrl: saved }) : null;
  return {
    firstName: s.firstName,
    item: s.item,
    stages: [
      { label: "Ordered", at: s.orderedAt, done: true },
      { label: "Shipped", at: s.shippedAt, done: shipped },
      { label: "Delivered", at: s.deliveredAt, done: s.deliveredAt !== null },
    ],
    tracking: url ? { url, label: trackingLinkLabel(s) } : null,
  };
}

/** The page for a token from the address bar, or null: malformed, unknown, replaced and expired look the same. */
export async function statusForToken(store: Pick<KudosStore, "getPublicStatus">, token: string): Promise<StatusPage | null> {
  if (!TOKEN.test(token)) return null;
  const status = await store.getPublicStatus(hashStatusToken(token));
  return status ? statusPageOf(status) : null;
}
