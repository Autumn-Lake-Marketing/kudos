import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUILT_APP_ON, startBuiltApp, titlesIn, type BuiltApp } from "./built-app";

/**
 * The real 404s, from the built app: this starts `next start` on the last `next build` and asks for
 * unknown URLs, so Next's own title resolver and streaming decide what the browser gets. Each 404
 * must carry exactly one <title>, ours. (Next's built-in 404 view added a second one, "404: This
 * page could not be found.", and browsers showed that.)
 *
 * Skipped unless TEST_BUILT_APP=1, because it needs a build: `npm run build && npm run test:built`.
 * CI runs it right after its build. The server gets a clean environment (no Supabase, Slack or open
 * access settings), so nothing outside is called.
 *
 * An unknown /admin/… URL gets the plain "Kudos – Page not found": Next serves every unknown URL
 * from the root 404, outside the admin layout. "Kudos – Admin · Page not found" is the tab of a
 * notFound() inside an admin page (an admin only), which needs a signed-in admin, so it isn't here:
 * test/tab-titles.test.ts covers its title.
 */

const NOT_FOUND_TAB = "Kudos – Page not found";

describe.skipIf(!BUILT_APP_ON)("the built app's 404s (next build + next start)", () => {
  let app: BuiltApp | null = null;
  let base = "";

  beforeAll(async () => {
    app = await startBuiltApp();
    base = app.base;
  }, 90_000);

  afterAll(async () => app?.stop());

  for (const url of ["/does-not-exist", "/admin/does-not-exist"]) {
    it(`${url} answers 404 with exactly one <title>, "${NOT_FOUND_TAB}", and our own view`, async () => {
      const res = await fetch(`${base}${url}`, { redirect: "manual" });
      expect(res.status).toBe(404);
      const html = await res.text();
      expect(titlesIn(html)).toEqual([NOT_FOUND_TAB]);
      expect(html).toContain("<h1>Page not found</h1>");
      expect(html).not.toContain("This page could not be found");
    });
  }
});
