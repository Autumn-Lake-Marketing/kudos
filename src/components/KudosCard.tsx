import { textColorFor } from "@/lib/kudos/types";

/**
 * A kudos card: the type's colour, the message's first line as the headline, a small chip with the
 * type's title and its square image on the right. The same layout as the PNG the card route draws
 * for Slack (src/app/api/cards/[token]/route.tsx), so the feed and Slack match.
 */
export function KudosCard({ title, color, headline, imageUrl, className = "" }: { title: string; color: string; headline: string; imageUrl: string | null; className?: string }) {
  const ink = textColorFor(color);
  return (
    <div className={`kudos-card ${className}`} style={{ background: color, color: ink }}>
      <div className="kudos-card-text">
        <p className="kudos-card-headline">{headline || "Your message goes here"}</p>
        <span className="kudos-card-chip" style={{ borderColor: ink, color: ink }}>
          {title || "Card title"}
        </span>
      </div>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- Storage URLs, site art and previews (blob:) come from many places.
        <img className="kudos-card-image" src={imageUrl} alt="" />
      ) : (
        <span className="kudos-card-image empty" aria-hidden="true" />
      )}
    </div>
  );
}
