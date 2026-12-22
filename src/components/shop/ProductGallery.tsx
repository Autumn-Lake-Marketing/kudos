"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { PrizeType } from "@/lib/domain/types";
import { GalleryKeys } from "./GalleryKeys";
import { PrizeImage } from "./PrizeImage";

/** The product page's own address with a photo (and the picked option) in the query. */
function photoHref(prizeId: string, image: number, option: string | undefined): string {
  const params = new URLSearchParams();
  if (image > 0) params.set("image", String(image));
  if (option) params.set("option", option);
  const query = params.toString();
  return `/rewards/${prizeId}${query ? `?${query}` : ""}`;
}

interface GalleryProps {
  prizeId: string;
  name: string;
  type: PrizeType;
  images: { id: string; alt: string; src?: string; stored: boolean }[];
  initial: number;
  option?: string;
}

/** Every photo is already authorized. Keep real links for new tabs and no-JS navigation,
 * but changing the selection here needs no server render or new Storage signatures. */
export function ProductGallery({ prizeId, name, type, images, initial, option }: GalleryProps) {
  // The URL is the source of truth when Back restores a cached product page.
  const params = useSearchParams();
  const last = images.length - 1;
  const selected = params ? Number.parseInt(params.get("image") ?? "0", 10) || 0 : initial;
  const imageIndex = Math.min(Math.max(selected, 0), Math.max(0, last));
  const main = images[imageIndex];
  function link(index: number) {
    const href = photoHref(prizeId, index, option);
    return {
      href,
      prefetch: false,
      onNavigate(event: { preventDefault(): void }) {
        event.preventDefault();
        window.history.replaceState(null, "", href);
      },
    };
  }

  return (
    <div className="gallery" aria-label="Photos" role="group">
      <div className="gallery-main">
        <PrizeImage src={main?.src} photoId={main?.stored ? main.id : undefined} priority alt={main?.alt || name} type={type} />
        {images.length > 1 ? (
          <>
            <Link
              {...link(imageIndex === 0 ? last : imageIndex - 1)}
              className="gallery-arrow prev"
              aria-label="Previous photo"
              data-gallery="prev"
            >
              <span aria-hidden="true">‹</span>
            </Link>
            <Link
              {...link(imageIndex === last ? 0 : imageIndex + 1)}
              className="gallery-arrow next"
              aria-label="Next photo"
              data-gallery="next"
            >
              <span aria-hidden="true">›</span>
            </Link>
            <span className="gallery-count small">
              {imageIndex + 1} / {images.length}
            </span>
          </>
        ) : null}
      </div>
      {images.length > 1 ? (
        <>
          <ul className="gallery-thumbs" aria-label="More photos">
            {images.map((img, i) => (
              <li key={img.id}>
                <Link
                  {...link(i)}
                  className={i === imageIndex ? "thumb selected" : "thumb"}
                  aria-label={`Photo ${i + 1}${img.alt ? `: ${img.alt}` : ""}`}
                  aria-current={i === imageIndex ? "true" : undefined}
                >
                  <PrizeImage src={img.src} photoId={img.stored ? img.id : undefined} alt="" type={type} />
                </Link>
              </li>
            ))}
          </ul>
          <GalleryKeys />
        </>
      ) : null}
    </div>
  );
}
