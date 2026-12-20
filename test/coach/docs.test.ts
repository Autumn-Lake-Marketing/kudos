import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BOT_LIMITS } from "@/lib/coach/limits";
import { COACH_TOOLS } from "@/lib/coach/tools";

const root = path.resolve(import.meta.dirname, "..", "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("the Kudos Coach connector is documented", () => {
  it("README: Connect a bot (URL, header, scopes, limits, every tool, drafts only, revoking) and the staging steps (migration first)", () => {
    const readme = read("README.md");
    for (const heading of ["## Kudos Coach connector", "### Connect a bot (Kudos Coach)", "### Coach drafts (the approval queue)", "### Special dates", "## Turning on the Kudos Coach connector for staging (Avi)"]) {
      expect(readme).toContain(heading);
    }
    const section = readme.slice(readme.indexOf("### Connect a bot (Kudos Coach)"), readme.indexOf("## Turning on the Kudos Coach connector"));
    expect(section).toContain("`https://<your Kudos site>/api/mcp`");
    expect(section).toContain("`Authorization: Bearer <the token>`");
    expect(section).toContain(`${BOT_LIMITS.perMinute} calls a minute and ${BOT_LIMITS.perDay.toLocaleString("en-US")} a day per token`);
    expect(section).toContain("**Revoke**");
    expect(section).toContain("shown **once**");
    for (const tool of COACH_TOOLS) expect(section, tool.name).toContain(`\`${tool.name}\``);
    expect(section).toContain("Waiting for admin approval");
    const staging = readme.slice(readme.indexOf("## Turning on the Kudos Coach connector for staging (Avi)"));
    expect(staging).toContain("`20261218000100_kudos_coach_connector.sql`");
    expect(staging.indexOf("**The database first.**")).toBeLessThan(staging.indexOf("**Then the code:**"));
    expect(staging).toContain("No new\nenvironment variables");
    expect(read("supabase/README.md")).toContain("20261218000100_kudos_coach_connector.sql");
    expect(read("CLAUDE.md")).toContain("Kudos Coach connector");
  });

  it("vercel.json doesn't build the branch; the only Coach cron is the scheduled posts' (every 5 minutes), never one for the MCP server", () => {
    const vercel = JSON.parse(read("vercel.json")) as { git: { deploymentEnabled: Record<string, boolean> }; crons: { path: string; schedule: string }[] };
    expect(vercel.git.deploymentEnabled["feat/kudos-coach-connector"]).toBe(false);
    // The connector added no cron; scheduled announcements (Dec 20, 2026) added exactly this one.
    expect(vercel.crons.filter((c) => c.path.includes("coach") || c.path.includes("mcp"))).toEqual([{ path: "/api/cron/coach-scheduled", schedule: "*/5 * * * *" }]);
  });
});
