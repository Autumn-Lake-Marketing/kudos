/**
 * The kudos card picture: its public URL (the card route, at an unguessable token per kudos) and
 * what it draws. Pure: the PNG route (src/app/api/cards/[token]/route.tsx), the web feed card and the
 * tests share it. Slack fetches the picture itself, so the site's public URL must be set
 * (NEXT_PUBLIC_SITE_URL, the staging URL): without it a card posts as today's plain kudos.
 */
import { appLink } from "@/lib/config";
import type { Kudos, KudosType, Person } from "@/lib/domain/types";
import { cardHeadline, textColorFor } from "./types";

export const CARD_WIDTH = 1000;
export const CARD_HEIGHT = 420;

/** /api/cards/<32 hex>: only a kudos with a card and a token has one. */
export const CARD_TOKEN = /^[0-9a-f]{32}$/;

/** The card picture's public URL, or null (no token, or no public site URL to give Slack). */
export function cardImageUrl(kudos: Pick<Kudos, "cardToken">): string | null {
  if (!kudos.cardToken || !CARD_TOKEN.test(kudos.cardToken)) return null;
  return appLink(`/api/cards/${kudos.cardToken}`);
}

export interface CardModel {
  color: string;
  ink: "#ffffff" | "#141414";
  headline: string;
  title: string;
  /** The type's image (absolute, or a site path to resolve), or null. */
  imageUrl: string | null;
}

/** What a kudos card shows: its type's colour, title and image, and the message's first line. */
export function cardModel(kudos: Pick<Kudos, "message">, type: Pick<KudosType, "color" | "title">, imageUrl: string | null, people: Map<string, Pick<Person, "displayName">> = new Map()): CardModel {
  return { color: type.color, ink: textColorFor(type.color), headline: cardHeadline(kudos.message, people) || "Kudos!", title: type.title, imageUrl };
}
