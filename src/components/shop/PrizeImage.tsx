import type { PrizeType } from "@/lib/domain/types";

export const TYPE_ICONS: Readonly<Record<PrizeType, string>> = {
  custom: "✨",
  gift_card: "🎁",
  apparel: "👕",
  donation: "💛",
  premium_gift: "🎀",
};

/** A prize photo (signed Storage URL or image URL), or a soft placeholder with the type's icon. */
export function PrizeImage({ src, alt, type, className = "" }: { src: string | undefined; alt: string; type: PrizeType; className?: string }) {
  if (!src) {
    return (
      <span className={`prize-image placeholder ${className}`} aria-hidden="true">
        {TYPE_ICONS[type]}
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- signed Storage URLs and admin-entered URLs come from many hosts.
  return <img className={`prize-image ${className}`} src={src} alt={alt} loading="lazy" />;
}
