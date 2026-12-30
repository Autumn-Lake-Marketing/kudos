"use client";

import { useEffect, useRef, useState } from "react";

/** Room kept above and below a stuck side column (matches `top` in `.home-side[data-sticky]`). */
const MARGIN = 40;

/**
 * A side column that stays in view while the main column scrolls past, but only while it fits
 * in the window: a taller one scrolls with the page as usual, so its bottom is never hidden.
 * Without JavaScript it's a plain column.
 */
export function StickySide({ children, ...props }: React.ComponentProps<"aside">) {
  const ref = useRef<HTMLElement>(null);
  const [fits, setFits] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setFits(el.offsetHeight + MARGIN <= window.innerHeight);
    check();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(el);
    window.addEventListener("resize", check);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", check);
    };
  }, []);

  return (
    <aside ref={ref} data-sticky={fits ? "" : undefined} {...props}>
      {children}
    </aside>
  );
}
