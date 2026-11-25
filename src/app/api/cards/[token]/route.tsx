import { ImageResponse } from "next/og";
import { getCardReader } from "@/lib/data";
import { CARD_HEIGHT, CARD_TOKEN, CARD_WIDTH, cardModel } from "@/lib/kudos/card";

export const dynamic = "force-dynamic";

/** The type's image as a data URL (fetched here, so the renderer never waits on another host twice), or null. */
async function imageData(src: string | null, base: string): Promise<string | null> {
  if (!src) return null;
  try {
    const url = new URL(src, base);
    if (url.protocol !== "https:" && url.origin !== new URL(base).origin && !src.startsWith("data:")) return null;
    if (src.startsWith("data:")) return src;
    const res = await fetch(url, { cache: "force-cache" });
    if (!res.ok) return null;
    const type = res.headers.get("content-type")?.split(";")[0] ?? "image/png";
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(type)) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 2 * 1024 * 1024) return null;
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * GET /api/cards/<token>: the kudos card as a PNG (next/og), for Slack's image block. Public (Slack
 * fetches it without signing in) but unguessable: a random 32-character token per kudos; any other
 * path is a 404. It shows only what the kudos channel already shows (the message's first line and
 * the card). Cached, since a kudos's message and card don't change.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!CARD_TOKEN.test(token)) return new Response("Not found", { status: 404 });
  const store = getCardReader();
  const kudos = await store.findKudosByCardToken(token);
  if (!kudos?.typeId) return new Response("Not found", { status: 404 });
  const type = await store.getKudosType(kudos.typeId);
  if (!type) return new Response("Not found", { status: 404 });
  const people = new Map((await store.listPeople()).flatMap((p) => (p.slackUserId ? [[p.slackUserId, p] as const] : [])));
  const model = cardModel(kudos, type, store.kudosTypeImageUrl(type), people);
  const image = await imageData(model.imageUrl, new URL(request.url).origin);

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", background: model.color, color: model.ink, padding: "48px 56px", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 28, maxWidth: image ? 620 : 880 }}>
          <div style={{ fontSize: 50, fontWeight: 700, lineHeight: 1.2 }}>{model.headline}</div>
          <div style={{ display: "flex" }}>
            <div style={{ border: `3px solid ${model.ink}`, borderRadius: 999, padding: "6px 22px", fontSize: 28, fontWeight: 600 }}>{model.title}</div>
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- next/og renders plain img elements. */}
        {image ? <img src={image} width={260} height={260} alt="" style={{ borderRadius: 24 }} /> : null}
      </div>
    ),
    { width: CARD_WIDTH, height: CARD_HEIGHT, headers: { "cache-control": "public, max-age=86400, s-maxage=86400" } },
  );
}
