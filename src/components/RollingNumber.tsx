"use client";

import NumberFlow from "@number-flow/react";
import { useEffect, useRef, useState } from "react";
import { rollingParts } from "@/lib/rolling-number";

const SPIN = { duration: 700, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const FADE = { duration: 200, easing: "ease-out" };

/**
 * A prominent number (a balance, a dashboard count) that rolls up to its value when the page loads,
 * and to the new value when it changes. `text` is the number as it should read ("1,250", "42%",
 * "$1,204.50"): it's always in the page as real text, which holds the width (no layout shift), is what
 * screen readers and page search get, and is all there is without JavaScript, with reduced motion, or
 * for text that isn't a number. The rolling digits sit on top of it, hidden from assistive tech.
 *
 * For the few numbers people look at first, not for tables or lists. Server and browser render the
 * same HTML; the roll only starts after hydration (globals.css, "Rolling numbers").
 */
export function RollingNumber({ text }: { text: string }) {
  const parts = rollingParts(text);
  const textRef = useRef<HTMLSpanElement>(null);
  // null: nothing rolls, only the text shows. Then "ready" (at zero) and "rolling" (at the value).
  const [stage, setStage] = useState<null | "ready" | "rolling">(null);
  const rolls = parts !== null;

  useEffect(() => {
    // The stylesheet keeps the text unseen only while a roll may still start: not with reduced motion,
    // and not once a late script has let the number appear (it would jump back to zero).
    if (!rolls || !textRef.current || getComputedStyle(textRef.current).opacity !== "0") return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      setStage("ready");
      second = requestAnimationFrame(() => setStage("rolling"));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [rolls]);

  if (!parts) return <>{text}</>;
  return (
    <span className="rolling-number" data-rolling={stage ? "" : undefined}>
      <span ref={textRef} className="rolling-number-text">
        {text}
      </span>
      {stage ? (
        <NumberFlow
          aria-hidden="true"
          className="rolling-number-digits"
          value={stage === "rolling" ? parts.value : 0}
          prefix={parts.prefix}
          suffix={parts.suffix}
          locales="en-US"
          format={parts.format}
          transformTiming={SPIN}
          opacityTiming={FADE}
        />
      ) : null}
    </span>
  );
}
