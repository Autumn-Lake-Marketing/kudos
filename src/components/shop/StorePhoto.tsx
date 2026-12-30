"use client";

import { useRef, useState, useSyncExternalStore, type ComponentProps } from "react";

// Keep successful private loads in this document only. A page must have just authorized
// the same photo and path. Never persist, share between users, or cache arbitrary remote URLs.
const reuseMs = 30 * 60 * 1000; // Storage signs for one hour.
const loaded = new Map<string, { url: string; until: number }>();

// Read on render. Loading a different picture must not itself trigger another render.
const subscribe = () => () => {};
function cachedUrl(key: string | null) {
  const entry = key ? loaded.get(key) : undefined;
  return entry && entry.until > Date.now() ? entry.url : null;
}

type Props = Omit<ComponentProps<"img">, "src" | "alt"> & { src: string; alt: string; photoId?: string };

export function StorePhoto({ src, alt, className, photoId, ...props }: Props) {
  const key = photoId ? photoId + ":" + src.split("?")[0] : null;
  // The server and hydration use the authorized src verbatim. On client navigations
  // (including an updated signature on the same card), read the current, unexpired URL.
  const cached = useSyncExternalStore(subscribe, () => cachedUrl(key), () => null);
  const [failed, setFailed] = useState<string | null>(null);
  const attached = useRef(false);
  const url = cached && cached !== failed ? cached : src;

  function remember() {
    // Re-renders, reused photos and repeated load events must not extend the deadline.
    if (!key || loaded.get(key)?.url === url) return;
    loaded.delete(key);
    loaded.set(key, { url, until: Date.now() + reuseMs });
    if (loaded.size > 128) loaded.delete(loaded.keys().next().value!);
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- private Storage photos and third-party hosts.
    <img className={className} src={url} alt={alt} {...props} onLoad={remember} ref={(image) => {
      // Only inspect complete on the first attachment. On a src change it can
      // still describe the previous request, so wait for the new load event.
      if (!image || attached.current) return;
      attached.current = true;
      if (image.complete && image.naturalWidth > 0) remember();
    }} onError={() => {
      if (key && loaded.get(key)?.url === url) loaded.delete(key);
      if (url !== src) setFailed(url);
    }} />
  );
}
