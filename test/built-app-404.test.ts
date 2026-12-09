import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

const ROOT = path.join(import.meta.dirname, "..");
const ON = process.env.TEST_BUILT_APP === "1";
const NOT_FOUND_TAB = "Kudos – Page not found";

/** A port nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

const titlesIn = (html: string) => [...html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map((m) => m[1]!);

describe.skipIf(!ON)("the built app's 404s (next build + next start)", () => {
  let server: ChildProcess | null = null;
  let base = "";
  let output = "";

  beforeAll(async () => {
    if (!existsSync(path.join(ROOT, ".next", "BUILD_ID"))) throw new Error("No build to start: run `npm run build` first.");
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    const child = spawn(path.join(ROOT, "node_modules", ".bin", "next"), ["start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server = child;
    child.stdout?.on("data", (d: Buffer) => (output += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (output += d.toString()));
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`next start exited (${child.exitCode}):\n${output}`);
      try {
        await fetch(`${base}/does-not-exist`, { redirect: "manual" });
        return;
      } catch {
        if (Date.now() > deadline) throw new Error(`next start didn't answer within 60 s:\n${output}`);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }, 90_000);

  afterAll(async () => {
    const child = server;
    if (!child || child.exitCode !== null) return;
    const exited = new Promise((r) => child.once("exit", r));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    await exited;
    clearTimeout(timer);
  });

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
