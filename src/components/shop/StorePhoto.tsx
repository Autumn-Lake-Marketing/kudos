"use client";

import { useState, type ComponentProps } from "react";

// A new Storage signature on every render defeats the browser's image cache. Only reuse photos
// this document actually loaded, and only when the server just authorized the same object again.
// Never persist signatures, share them between users on the server, or cache arbitrary remote URLs.
const loaded = new Map<string, string>();

type Props = Omit<ComponentProps<"img">, "src" | "alt"> & { src: string; alt: string; photoId?: string };

export function StorePhoto({ src, alt, className, photoId, ...props }: Props) {
  const key = photoId ? photoId + ":" + src.split("?")[0] : null;
  const [previous] = useState(() => key && loaded.get(key));
  const [retry, setRetry] = useState(false);
  const url = !retry && previous ? previous : src;

  function remember() {
    if (!key) return;
    loaded.delete(key);
    loaded.set(key, url);
    if (loaded.size > 128) loaded.delete(loaded.keys().next().value!);
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- private Storage photos and third-party hosts.
    <img className={className} src={url} alt={alt} {...props} onLoad={remember} onError={() => {
      if (key) loaded.delete(key);
      if (url !== src) setRetry(true);
    }} />
  );
}
