"use client";

/** "Print": the browser's print dialog (the page's print styles hide everything but the poster). */
export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button type="button" className="button" onClick={() => window.print()}>
      {label}
    </button>
  );
}
