"use client";

import { useEffect, useState } from "react";

/**
 * Copies `text`. It says "Copied" only when the browser took it; when it can't (no permission, an old
 * browser), it says so, and the text beside it can still be selected by hand.
 */
export function CopyButton({ text, label = "Copy", what }: { text: string; label?: string; /** What it copies, for a screen reader ("ZIP code"). */ what?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), state === "copied" ? 2_000 : 6_000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <span className="copy">
      <button
        type="button"
        className="button secondary small copy-button"
        aria-label={what ? `${label} ${what}` : undefined}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setState("copied");
          } catch {
            setState("failed");
          }
        }}
      >
        {state === "copied" ? "Copied" : label}
      </button>
      <span className={state === "failed" ? "small error" : "visually-hidden"} role="status">
        {state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy. Select the text instead." : ""}
      </span>
    </span>
  );
}
