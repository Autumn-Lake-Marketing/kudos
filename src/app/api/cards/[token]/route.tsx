import { ImageResponse } from "next/og";
import { cardImageData } from "@/lib/kudos/card-image-data";
import { getCardReader } from "@/lib/data";
import { CARD_HEIGHT, CARD_TOKEN, CARD_WIDTH, cardModel } from "@/lib/kudos/card";
import { cardImage } from "@/lib/kudos/card-image";

export const dynamic = "force-dynamic";

/**
 * GET /api/cards/<token>: the kudos card as a PNG (next/og), for Slack's image block. Public (Slack
 * fetches it without signing in) but unguessable: a random 32-character token per kudos; any other
 * path is a 404. It shows only what the kudos channel already shows (the message's first line and
 * the card). Cached, since a kudos's message and card don't change.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!CARD_TOKEN.test(token)) return new Response("Not found", { status: 404 });
  const store = getCardReader();
  const kudos = await store.findKudosByCardToken(token);
  if (!kudos?.typeId) return new Response("Not found", { status: 404 });
  const type = await store.getKudosType(kudos.typeId);
  if (!type) return new Response("Not found", { status: 404 });
  // Only the people the message mentions (for "@name" in the headline).
  const mentioned = [...new Set([...kudos.message.matchAll(/<@([UW][A-Z0-9]+)/g)].map((m) => m[1]!))].slice(0, 50);
  const people = new Map((mentioned.length ? await store.getPeopleBySlackIds(mentioned) : []).map((p) => [p.slackUserId!, p] as const));
  const model = cardModel(kudos, type, store.kudosTypeImageUrl(type), people);
  const image = await cardImageData(model.imageUrl);

  return new ImageResponse(cardImage(model, image), {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    headers: { "cache-control": "public, max-age=86400, s-maxage=86400" },
  });
}
