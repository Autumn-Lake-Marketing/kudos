import type { CardModel } from "./card";

/**
 * The card picture's layout for next/og (flexbox only, inline styles): the colour, the headline,
 * the title chip and the image on the right. The web feed's KudosCard draws the same with CSS.
 */
export function cardImage(model: CardModel, image: string | null) {
  return (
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
  );
}
