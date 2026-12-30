import { describe, expect, it } from "vitest";
import nextConfig, { SECURITY_HEADERS, STATUS_PAGE_HEADERS } from "../next.config";

describe("F25: security headers on every route", () => {
  it("applies the header set to all paths", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toEqual([
      { source: "/:path*", headers: SECURITY_HEADERS },
      { source: "/track/:path*", headers: STATUS_PAGE_HEADERS },
    ]);
  });

  it("the public status page is never indexed or cached, and its address never leaves in a Referer", () => {
    const h = Object.fromEntries(STATUS_PAGE_HEADERS.map((x) => [x.key, x.value]));
    expect(h).toEqual({ "X-Robots-Tag": "noindex, nofollow, noarchive", "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  });

  it("forbids framing, sniffing and plugins, and keeps referrers to the origin", () => {
    const h = Object.fromEntries(SECURITY_HEADERS.map((x) => [x.key, x.value]));
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Content-Security-Policy"]).toBe("frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    expect(h["Permissions-Policy"]).toMatch(/camera=\(\), microphone=\(\), geolocation=\(\)/);
  });

  it("doesn't set a script-src that would break Next's inline scripts", () => {
    const csp = SECURITY_HEADERS.find((x) => x.key === "Content-Security-Policy")!.value;
    expect(csp).not.toMatch(/script-src|default-src/);
  });
});
