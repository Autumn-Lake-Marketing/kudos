import { Figtree } from "next/font/google";

/**
 * Figtree (docs/DESIGN.md, section 2.4), self-hosted: Next downloads it at build time and serves it from
 * our own site, so no page ever asks Google for a font. A variable font, so every weight is one file.
 */
export const figtree = Figtree({ subsets: ["latin"], display: "swap", variable: "--font-figtree" });
