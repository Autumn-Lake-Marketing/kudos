/**
 * A shipment's tracking (pure): the carriers, the link each makes from a tracking number, and what an
 * admin may enter. Kudos never opens these links or asks a carrier anything: an admin moves each
 * order along by hand, and people follow the carrier's own page.
 */
import { isPrivateAmazonLink } from "./amazon";

export const CARRIERS = ["USPS", "UPS", "FedEx", "Amazon", "Other"] as const;
export type Carrier = (typeof CARRIERS)[number];

const LINKS: Readonly<Record<"USPS" | "UPS" | "FedEx", string>> = {
  USPS: "https://tools.usps.com/go/TrackConfirmAction?tLabels=",
  UPS: "https://www.ups.com/track?tracknum=",
  FedEx: "https://www.fedex.com/fedextrack/?trknbr=",
};

/** Carriers whose tracking page Kudos can link to from the number alone. */
export const NUMBER_CARRIERS = Object.keys(LINKS) as (keyof typeof LINKS)[];

/** One of our carriers, from what's saved (older orders have it as someone typed it). */
export function carrierOf(text: string | null | undefined): Carrier | null {
  const value = text?.trim().toLowerCase();
  return CARRIERS.find((c) => c.toLowerCase() === value) ?? null;
}

/** The carrier's own page for a number, or null when it has no such link. */
export function carrierUrl(carrier: string | null | undefined, number: string | null | undefined): string | null {
  const known = carrierOf(carrier);
  const clean = number?.replace(/\s+/g, "") ?? "";
  if (!clean || !known || !(known in LINKS)) return null;
  return `${LINKS[known as keyof typeof LINKS]}${encodeURIComponent(clean)}`;
}

export interface Tracking {
  trackingUrl: string | null;
  trackingNumber?: string | null;
  trackingCarrier?: string | null;
}

/** Where to follow the package: the link an admin gave, else the carrier's page for the number. */
export function trackingLink(t: Tracking): string | null {
  if (t.trackingUrl && /^https:\/\//i.test(t.trackingUrl)) return t.trackingUrl;
  return carrierUrl(t.trackingCarrier, t.trackingNumber);
}

/** "Track with UPS" / "Track the package". */
export function trackingLinkLabel(t: Pick<Tracking, "trackingCarrier">): string {
  const carrier = carrierOf(t.trackingCarrier);
  return carrier && carrier !== "Other" ? `Track with ${carrier}` : "Track the package";
}

/** Tracking links must be https so they're safe to show as links. */
export function parseTrackingUrl(text: string): { ok: true; url: string | null } | { ok: false; message: string } {
  const value = text.trim();
  if (!value) return { ok: true, url: null };
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || /\s/.test(value)) throw new Error("not https");
    // "|" ends a link's address in Slack's <url|label> (and URL() keeps it), so it's encoded.
    return { ok: true, url: url.toString().replace(/\|/g, "%7C") };
  } catch {
    return { ok: false, message: "Tracking links must start with https://" };
  }
}

export interface TrackingInput {
  carrier: Carrier;
  trackingNumber: string | null;
  trackingUrl: string | null;
}

/** What "Mark shipped" or "Correct the tracking" sent, checked. The database checks the same rules. */
export function parseTracking(form: { carrier: string; number: string; url: string; shareable: boolean }): { ok: true; tracking: TrackingInput } | { ok: false; message: string } {
  const carrier = carrierOf(form.carrier);
  if (!carrier) return { ok: false, message: "Pick the carrier." };
  const parsed = parseTrackingUrl(form.url);
  if (!parsed.ok) return parsed;
  const { url } = parsed;
  if (url && url.length > 1000) return { ok: false, message: "Keep the tracking link under 1,000 characters." };
  if (url && (new URL(url).username || new URL(url).password)) return { ok: false, message: "That tracking link has a sign-in in it. Use one anyone can open." };
  if (url && isPrivateAmazonLink(url)) {
    return { ok: false, message: "That's a private Amazon page only the buyer can open. In Amazon, open Track package and use “Share tracking”." };
  }
  const number = form.number.trim() || null;
  if (number && !/^[A-Za-z0-9 -]{4,60}$/.test(number)) return { ok: false, message: "A tracking number has only letters, digits, spaces and dashes (4 to 60)." };
  if (!url && !number) return { ok: false, message: "Add a tracking number or a tracking link." };
  if (!url && !carrierUrl(carrier, number)) return { ok: false, message: `${carrier === "Other" ? "For another carrier" : "For Amazon"}, add a tracking link anyone can open.` };
  if (url && !form.shareable) return { ok: false, message: "Tick that the link is a shareable tracking link, not a private order page." };
  return { ok: true, tracking: { carrier, trackingNumber: number, trackingUrl: url } };
}
