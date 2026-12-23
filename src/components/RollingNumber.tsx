"use client";

import NumberFlow from "@number-flow/react";
import { useEffect, useRef, useState } from "react";
import { rollingParts } from "@/lib/rolling-number";

const SPIN = { duration: 700, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const FADE = { duration: 200, easing: "ease-out" };
/** The digits go once the roll is over, a moment after the longest of the two. */
const ROLL_MS = 900;

/** Not yet (the server's HTML); rolling from a value, once `started` to the new one; over. */
type Roll = "idle" | { from: number; started: boolean } | "done";

/**
 * A prominent number (a balance, a dashboard count) that rolls up to its value when the page loads,
 * and to the new value when it changes. `text` is the number as it should read ("1,250", "42%",
 * "$1,204.50"): it's always in the page as real text, which holds the width (no layout shift), is what
 * screen readers get, and is all there is without JavaScript, with reduced motion, for text that isn't
 * a number, and once the roll is over. The rolling digits sit on top of it only while they roll,
 * hidden from assistive tech.
 *
 * For the few numbers people look at first, not for tables or lists. Server and browser render the
 * same HTML; the roll only starts after hydration (globals.css, "Rolling numbers").
 */
export function RollingNumber({ text }: { text: string }) {
  const parts = rollingParts(text);
  const textRef = useRef<HTMLSpanElement>(null);
  const [roll, setRoll] = useState<Roll>("idle");
  const [shown, setShown] = useState(text);
  if (shown !== text) {
    // It changed while the page is open: roll on from what it said.
    setShown(text);
    setRoll({ from: rollingParts(shown)?.value ?? 0, started: false });
  }

  useEffect(() => {
    if (roll === "done") return;
    if (roll === "idle") {
      // The stylesheet keeps the text unseen only while a roll may still start: not with reduced motion,
      // and not once a late script has let the number appear (it would jump back to zero).
      if (!textRef.current || getComputedStyle(textRef.current).opacity !== "0") return;
      const frame = requestAnimationFrame(() => setRoll({ from: 0, started: false }));
      return () => cancelAnimationFrame(frame);
    }
    if (!roll.started) {
      const frame = requestAnimationFrame(() => setRoll({ ...roll, started: true }));
      return () => cancelAnimationFrame(frame);
    }
    const timer = setTimeout(() => setRoll("done"), ROLL_MS);
    return () => clearTimeout(timer);
  }, [roll]);

  if (!parts) return <>{text}</>;
  const rolling = typeof roll === "object" ? roll : null;
  return (
    <span className="rolling-number" data-rolling={rolling ? "on" : roll === "done" ? "done" : undefined}>
      <span ref={textRef} className="rolling-number-text">
        {text}
      </span>
      {rolling ? (
        <NumberFlow
          aria-hidden="true"
          className="rolling-number-digits"
          value={rolling.started ? parts.value : rolling.from}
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
