import type { NextConfig } from "next";

/**
 * Sent with every response. No pages may frame Kudos (clickjacking), browsers mustn't guess
 * content types, links to other sites only learn the origin, and powerful browser features are
 * off. The CSP is deliberately narrow (framing, <base> and plugins only): a script-src policy
 * would need nonces for Next's inline scripts.
 */
export const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

/**
 * The public order status page: its address is a secret, so it's never indexed, kept by a cache or sent
 * on to the carrier's site when they follow the tracking link.
 */
export const STATUS_PAGE_HEADERS = [
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "Cache-Control", value: "private, no-store" },
  { key: "Referrer-Policy", value: "no-referrer" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Don't let `next dev` write AGENTS.md into the repo; CLAUDE.md covers our conventions.
  agentRules: false,
  devIndicators: false,
  // The card picture route reads the built-in card art from public/kudos-types (no HTTP fetch).
  outputFileTracingIncludes: { "/api/cards/[token]": ["./public/kudos-types/*.svg"] },
  experimental: {
    // Server actions accept 1 MB by default, too little for a photo upload (2 MB each). 4 MB stays
    // under Vercel's ~4.5 MB request cap; the forms send at most MAX_UPLOAD_BYTES_PER_REQUEST of
    // photos at once (src/lib/points/prize-photos.ts), one gift at a time for the import.
    serverActions: { bodySizeLimit: "4mb" },
  },
  async headers() {
    // Of two values for one header the later rule wins.
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      { source: "/track/:path*", headers: STATUS_PAGE_HEADERS },
    ];
  },
};

export default nextConfig;
