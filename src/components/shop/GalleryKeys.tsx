"use client";

import { useEffect } from "react";

/**
 * The product gallery's arrow keys: ← and → follow the page's own previous / next photo links
 * (the server-rendered `?image=i` links, which also work without JavaScript). Ignored while
 * typing in a field or with a modifier key held.
 */
export function GalleryKeys() {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      // The target can be the window or the document (not an element) when nothing is focused.
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select, button, [contenteditable='true']")) return;
      const which = event.key === "ArrowLeft" ? "prev" : event.key === "ArrowRight" ? "next" : null;
      if (!which) return;
      const link = document.querySelector<HTMLAnchorElement>(`a[data-gallery="${which}"]`);
      if (!link) return;
      event.preventDefault();
      link.click();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
