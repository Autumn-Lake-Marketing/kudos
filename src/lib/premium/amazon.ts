/**
 * Amazon's store and link-shortener hosts (pure). Kudos never requests one: not the daily price check,
 * not a redirect that leads there, nothing else on the server. Matched on the parsed host name, so
 * "amazonia-books.example" or "example.com/amazon.com" isn't Amazon. The backup buy link's database
 * check has the same rule.
 */
import type { PrizeSourcing } from "@/lib/domain/types";

const STORE = /^(?:.+\.)?amazon\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
/** amzn.to, amzn.com, amzn.eu, amzn.asia… and a.co. */
const SHORT = /^(?:.+\.)?(?:amzn\.[a-z]+|a\.co)$/;

export function isAmazonHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  return STORE.test(host) || SHORT.test(host);
}

/** Whether a link goes to Amazon. Something that isn't a link doesn't. */
export function isAmazonUrl(link: string | URL | null | undefined): boolean {
  if (!link) return false;
  try {
    return isAmazonHost(typeof link === "string" ? new URL(link.trim()).hostname : link.hostname);
  } catch {
    return false;
  }
}

/** What the daily check says about a link that led to Amazon (it stopped before going there). */
export const AMAZON_REDIRECT_REASON = "The link leads to Amazon, which Kudos never checks.";

/**
 * Whether a gift is bought on Amazon, so its price is only ever updated by hand: its link is Amazon's,
 * or the daily check found that it leads there (until an admin changes the buying details).
 */
export function soldOnAmazon(s: Pick<PrizeSourcing, "buyUrl" | "botResult" | "botNote" | "botCheckedAt" | "updatedAt"> | null | undefined): boolean {
  if (!s) return false;
  if (isAmazonUrl(s.buyUrl)) return true;
  return s.botResult === "manual" && s.botNote === AMAZON_REDIRECT_REASON && Boolean(s.botCheckedAt) && !(s.updatedAt && s.updatedAt.getTime() > s.botCheckedAt!.getTime());
}

export const AMAZON_PRICE_NOTE = "Update price manually";
export const AMAZON_PRICE_DETAIL = "It's sold on Amazon, which Kudos never checks. Look at the price yourself and record a price check.";

/**
 * Amazon's own pages only its buyer can open (order details, "Track package" from Your Orders), or
 * any Amazon link with an order number in it. A shipment shared from Amazon (its "Share tracking"
 * link), track.amazon.com and its short links are fine.
 */
export function isPrivateAmazonLink(link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (!isAmazonHost(url.hostname)) return false;
  let whole = `${url.pathname}${url.search}`;
  try {
    whole = decodeURIComponent(whole);
  } catch {
    // Checked as it is.
  }
  if (/\d{3}-\d{7}-\d{7}/.test(whole) || /[?&]order_?id=/i.test(whole)) return true;
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (SHORT.test(host) || host === "track.amazon.com") return false;
  return !/share/i.test(whole);
}
