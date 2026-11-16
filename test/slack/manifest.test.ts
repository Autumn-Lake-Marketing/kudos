import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGE_SHORTCUT_CALLBACK_ID, SLASH_COMMAND } from "@/lib/slack/ids";

const root = path.resolve(import.meta.dirname, "..", "..");
const manifest = readFileSync(path.join(root, "slack", "manifest.yml"), "utf8");

describe("slack/manifest.yml", () => {
  it("declares the slash command and message shortcut the handlers expect", () => {
    expect(manifest).toMatch(new RegExp(`command: ${SLASH_COMMAND}\\n`));
    expect(manifest).toMatch(new RegExp(`callback_id: ${MESSAGE_SHORTCUT_CALLBACK_ID}\\n`));
    expect(manifest).toMatch(/type: message\n/);
    expect(manifest).toMatch(/should_escape: true/);
  });

  it("points every request URL at a route handler that exists, using a placeholder host", () => {
    const urls = [...manifest.matchAll(/(?:url|request_url): (\S+)/g)].map((m) => m[1] as string);
    expect(urls).toHaveLength(3);
    for (const url of urls) {
      const { host, pathname } = new URL(url);
      expect(host).toBe("your-app.vercel.app");
      expect(existsSync(path.join(root, "src", "app", ...pathname.split("/").filter(Boolean), "route.ts")), pathname).toBe(
        true,
      );
    }
  });

  it("no longer mentions values (template buttons use the existing interactivity URL, no new scopes)", () => {
    expect(manifest).not.toMatch(/#value|\bvalues?\b/i);
    expect(manifest).toMatch(/usage_hint: "@person \[\+points\] your message \| balance \| prizes \| help"/);
  });

  it("enables interactivity and requests the bot scopes Kudos uses", () => {
    expect(manifest).toMatch(/interactivity:\n\s+is_enabled: true/);
    for (const scope of ["commands", "chat:write", "chat:write.public", "im:write", "users:read", "users:read.email", "channels:read"]) {
      expect(manifest).toMatch(new RegExp(`- ${scope.replace(".", "\\.")}(\\s|$)`));
    }
    expect(manifest).toMatch(/- team_join/);
    expect(manifest).toMatch(/- user_change/);
  });
});
