"use client";

import { useState, type ComponentProps } from "react";

// A new Storage signature on every render defeats the browser's image cache. Only reuse photos
// this document actually loaded, and only when the server just authorized the same object again.
// Never persist signatures, share them between users on the server, or cache arbitrary remote URLs.
// Storage signs for one hour. Stop reusing well before then, even if a photo stays popular.
const reuseMs = 30 * 60 * 1000;
const loaded = new Map<string, { url: string; until: number }>();

type Props = Omit<ComponentProps<"img">, "src" | "alt"> & { src: string; alt: string; photoId?: string };

export function StorePhoto({ src, alt, className, photoId, ...props }: Props) {
  const key = photoId ? photoId + ":" + src.split("?")[0] : null;
  const [previous, forget] = useState(() => {
    const photo = key ? loaded.get(key) : undefined;
    return photo && photo.until > Date.now() ? { ...photo, key } : null;
  });
  const cached = previous?.key === key ? previous : null;
  const url = cached?.url ?? src;

  function remember() {
    if (!key) return;
    loaded.delete(key);
    loaded.set(key, { url, until: cached?.until ?? Date.now() + reuseMs });
    if (loaded.size > 128) loaded.delete(loaded.keys().next().value!);
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- private Storage photos and third-party hosts.
    <img className={className} src={url} alt={alt} {...props} onLoad={remember} ref={(image) => {
      // A high-priority image can finish before hydration attaches the load listener.
      if (image?.complete && image.naturalWidth > 0) remember();
    }} onError={() => {
      if (key && loaded.get(key)?.url === url) loaded.delete(key);
      if (cached) forget(null);
    }} />
  );
}
