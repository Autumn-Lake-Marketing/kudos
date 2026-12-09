import type { Metadata } from "next";
import NextNotFound from "next/dist/client/components/builtin/not-found";

/**
 * Every 404 (unknown URLs and notFound()): Next's own "404 | This page could not be found." view,
 * unchanged; this file only names the tab ("Kudos – Page not found", or
 * "Kudos – Admin · Page not found" under /admin).
 */
export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return <NextNotFound />;
}
