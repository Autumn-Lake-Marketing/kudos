/**
 * Browser tab titles. Every page's tab reads "Kudos – <Page>" (an en dash with spaces); the home
 * page sets no title of its own, so its tab is just "Kudos". Admin pages read
 * "Kudos – Admin · <Page>": the admin layout's template (Next applies only the nearest template,
 * so it spells out "Kudos – " again). A page gives only its own short name, never "Kudos".
 * test/tab-titles.test.ts checks that every page has a title.
 */
import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";

/** The root layout's title: the home page's tab and every other page's prefix. */
export const ROOT_TITLE = { default: "Kudos", template: "Kudos – %s" } satisfies Metadata["title"];

/**
 * The admin layout's title. Its "Kudos – Admin" default would show only on an admin page with no
 * title of its own, and the test keeps there being none.
 */
export const ADMIN_TITLE = { default: "Admin", template: "Kudos – Admin · %s" } satisfies Metadata["title"];

/**
 * A dynamic page's title: the item's name, read through the visitor's own store (so it's never
 * more than they may see), or `fallback` when it's missing, blank, not theirs to see or the read
 * fails. A page that ends in notFound() never shows it: Next titles a 404 from the layouts and
 * not-found.tsx only.
 */
export async function titleFrom(fallback: string, read: () => Promise<string | null | undefined>): Promise<Metadata> {
  try {
    const name = (await read())?.replace(/\s+/g, " ").trim();
    return { title: name || fallback };
  } catch (error) {
    // Next's own signals (redirect, notFound, dynamic rendering) must pass through.
    unstable_rethrow(error);
    return { title: fallback };
  }
}
