import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BALANCE_COMMAND, HELP_COMMAND, MESSAGE_SHORTCUT_CALLBACK_ID, PRIZES_COMMAND, SLASH_COMMAND } from "@/lib/slack/ids";

const root = path.resolve(import.meta.dirname, "..", "..");
const manifest = readFileSync(path.join(root, "slack", "manifest.yml"), "utf8");

/** The slash_commands entries, field by field (the manifest is plain, two-space indented YAML). */
function slashCommands(): Record<string, string>[] {
  const section = /\n  slash_commands:\n([\s\S]*?)\n  \S/.exec(manifest)?.[1] ?? "";
  return section
    .split(/\n    - /)
    .map((entry) => entry.replace(/^\s*- /, ""))
    .filter((entry) => entry.trim().startsWith("command:"))
    .map((entry) =>
      Object.fromEntries(
        entry.split("\n").map((line) => {
          const m = /^\s*([a-z_]+): (.*)$/.exec(line);
          if (!m) throw new Error(`unexpected slash_commands line: ${line}`);
          const value = m[2]!.trim();
          return [m[1]!, value.startsWith('"') ? (JSON.parse(value) as string) : value];
        }),
      ),
    );
}

describe("slack/manifest.yml", () => {
  it("declares the slash commands and message shortcut the handlers expect", () => {
    expect(manifest).toMatch(new RegExp(`command: ${SLASH_COMMAND}\\n`));
    expect(manifest).toMatch(new RegExp(`callback_id: ${MESSAGE_SHORTCUT_CALLBACK_ID}\\n`));
    expect(manifest).toMatch(/type: message\n/);
    expect(manifest).toMatch(/should_escape: true/);
  });

  it("registers every Kudos command, so typing /ku lists them all, each sent to the commands route", () => {
    const commands = slashCommands();
    expect(commands.map((c) => c.command)).toEqual([SLASH_COMMAND, BALANCE_COMMAND, PRIZES_COMMAND, HELP_COMMAND]);
    for (const command of commands) {
      expect(command.command, command.command).toMatch(/^\/kudos/);
      expect(command.url, command.command).toBe("https://YOUR-APP.vercel.app/api/slack/commands");
      expect(command.should_escape, command.command).toBe("true");
    }
    expect(commands.map(({ command, description, usage_hint }) => ({ command, description, usage_hint }))).toEqual([
      { command: "/kudos", description: "Give kudos to teammates", usage_hint: "@person your message (admins: +points)" },
      { command: "/kudos-balance", description: "See your points balance", usage_hint: undefined },
      { command: "/kudos-prizes", description: "See prizes you can redeem", usage_hint: undefined },
      { command: "/kudos-help", description: "Everything you can do with Kudos", usage_hint: undefined },
    ]);
  });

  it("points every request URL at a route handler that exists, using a placeholder host", () => {
    const urls = [...manifest.matchAll(/(?:url|request_url|message_menu_options_url): (\S+)/g)].map((m) => m[1] as string);
    // Four slash commands, events, interactivity and the Options Load URL (the points field).
    expect(urls).toHaveLength(7);
    for (const url of urls) {
      const { host, pathname } = new URL(url);
      expect(host).toBe("your-app.vercel.app");
      expect(existsSync(path.join(root, "src", "app", ...pathname.split("/").filter(Boolean), "route.ts")), pathname).toBe(
        true,
      );
    }
  });

  it("the points field's options come from /api/slack/options (Select Menus → Options Load URL)", () => {
    expect(manifest).toMatch(/interactivity:\n\s+is_enabled: true\n\s+request_url: https:\/\/YOUR-APP\.vercel\.app\/api\/slack\/interactions\n(?:\s+#[^\n]*\n)?\s+message_menu_options_url: https:\/\/YOUR-APP\.vercel\.app\/api\/slack\/options\n/);
  });

  it("no longer mentions values or templates (the kudos types use the existing interactivity URL, no new scopes)", () => {
    expect(manifest).not.toMatch(/templates?/i);
    expect(manifest).not.toMatch(/#value|\bvalues?\b/i);
    expect(manifest).toMatch(/usage_hint: "@person your message \(admins: \+points\)"/);
    expect(manifest.match(/usage_hint:/g)).toHaveLength(1);
  });

  it("enables interactivity and requests the bot scopes Kudos uses", () => {
    expect(manifest).toMatch(/interactivity:\n\s+is_enabled: true/);
    for (const scope of ["commands", "chat:write", "chat:write.public", "im:write", "users:read", "users:read.email", "channels:read"]) {
      expect(manifest).toMatch(new RegExp(`- ${scope.replace(".", "\\.")}(\\s|$)`));
    }
    expect(manifest).toMatch(/- team_join/);
    expect(manifest).toMatch(/- user_change/);
  });

  it("turns on the Home tab and its app_home_opened event (round 1), with no new scope", () => {
    expect(manifest).toMatch(/app_home:\n\s+home_tab_enabled: true/);
    expect(manifest).toMatch(/bot_events:\n(?:\s+- \w+[^\n]*\n)*\s+- app_home_opened/);
    expect(manifest).not.toMatch(/home_tab_enabled: false/);
    // views.publish needs no scope beyond what the app has: the bot scopes are unchanged.
    const bot = /\n    bot:\n([\s\S]*?)\nsettings:/.exec(manifest)![1]!;
    expect([...bot.matchAll(/- ([a-z:.]+)/g)].map((m) => m[1])).toEqual(["commands", "chat:write", "chat:write.public", "im:write", "users:read", "users:read.email", "channels:read"]);
    const events = /bot_events:\n([\s\S]*?)\n  interactivity:/.exec(manifest)![1]!;
    expect([...events.matchAll(/- ([a-z_]+)/g)].map((m) => m[1])).toEqual(["team_join", "user_change", "app_home_opened"]);
  });
});
