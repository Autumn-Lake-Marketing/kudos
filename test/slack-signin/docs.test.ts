import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Slack sign-in steps 2 and 5: Google is gone from the code, UI and setup docs; Slack's setup is written down. */
const root = path.resolve(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const section = (doc: string, heading: string) => {
  const start = doc.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const end = doc.indexOf("\n## ", start + heading.length);
  return doc.slice(start, end < 0 ? undefined : end);
};
const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });

describe("no Google sign-in left", () => {
  it("nothing in src asks Supabase for Google or checks for it (the QR page's robots line is about search engines)", () => {
    for (const file of filesUnder(path.join(root, "src")).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts"))) {
      const text = readFileSync(file, "utf8").replace(/googleBot/g, "");
      expect(text, path.relative(root, file)).not.toMatch(/["']google["']|signInWithGoogle|Sign in with Google|work Google account/);
    }
  });

  it(".env.example has no Google sign-in keys; the local CLI's Slack (OIDC) keys instead", () => {
    const env = read(".env.example");
    // The one thing Google does is check delivery addresses (its own block); nothing about signing in.
    const block = /# Delivery addresses: [\s\S]*?\nKUDOS_TEST_GOOGLE_ADDRESS_URL=\n/;
    expect(env.match(block)?.[0]).not.toMatch(/sign|OAuth|client/i);
    expect(env.replace(block, "")).not.toMatch(/google/i);
    expect(env).toMatch(/^SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_CLIENT_ID=$/m);
    expect(env).toMatch(/^SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_SECRET=$/m);
    expect(env).toContain("Slack (OIDC)");
  });

  it("the README's setup never sends anyone to Google", () => {
    const readme = read("README.md");
    for (const words of ["Sign in with Google", "Turn on Google sign-in", "Google Cloud", "SUPABASE_AUTH_EXTERNAL_GOOGLE", "sign in with Google", "Google account"]) {
      expect(readme, words).not.toContain(words);
    }
    expect(read("supabase/config.toml")).not.toMatch(/\[auth\.external\.google\]/);
    expect(read("supabase/config.toml")).toMatch(/\[auth\.external\.slack_oidc\]\nenabled = true\nclient_id = "env\(SUPABASE_AUTH_EXTERNAL_SLACK_OIDC_CLIENT_ID\)"/);
  });
});

describe("Sign in with Slack is documented", () => {
  const readme = read("README.md");

  it("how it works and what to set up", () => {
    const docs = section(readme, "## Sign in with Slack\n");
    for (const words of [
      "Slack (OIDC)",
      "https://<project-ref>.supabase.co/auth/v1/callback",
      "`openid`, `email`, `profile`",
      "Client ID and Client Secret",
      "`<site>/auth/callback`",
      "KUDOS_SLACK_TEAM_ID",
      "NEXT_PUBLIC_SITE_URL",
      "You're not on the Kudos team",
      "Admins only",
      "20261213000100_kudos_slack_signin.sql",
    ]) {
      expect(docs, words).toContain(words);
    }
  });

  it("the staging runbook: code and database together, turning open access off is the only switch, a smoke test", () => {
    const runbook = section(readme, "## Sign in with Slack for staging (Avi)");
    for (const words of ["20261213000100_kudos_slack_signin.sql", "KUDOS_SLACK_TEAM_ID", "delete `KUDOS_OPEN_ACCESS`", "That's the only step", "Smoke test", "SLACK-SIGNIN-TODOS.md", "feat/kudos-slack-signin", "Slack (OIDC)", "openid"]) {
      expect(runbook, words).toContain(words);
    }
    expect(read("supabase/README.md")).toContain("20261213000100_kudos_slack_signin.sql");
    expect(read("CLAUDE.md")).toContain("kudosGate()");
  });

  it("the env table and step 5 cover the Slack app's credentials and the workspace id", () => {
    const setup = section(readme, "## Set up staging (step by step)");
    expect(setup).toContain("| `KUDOS_SLACK_TEAM_ID` |");
    expect(setup).toContain("**Authentication → Sign In / Providers → Slack (OIDC)**");
    expect(setup).toContain("**Sign in with Slack**");
    expect(setup).toContain("`YOUR-PROJECT-REF`");
  });

  it("the Slack manifest has Sign in with Slack's redirect URL, and no sign-in scopes in the bot's install", () => {
    const manifest = read("slack/manifest.yml");
    expect(manifest).toMatch(/oauth_config:\n(?:\s+#.*\n)*\s+redirect_urls:\n\s+- https:\/\/YOUR-PROJECT-REF\.supabase\.co\/auth\/v1\/callback\n/);
    // Slack wants openid / email / profile in their own OAuth flow (Supabase asks at sign-in).
    expect(manifest).not.toMatch(/^\s+user:\s*$/m);
    expect(manifest).not.toMatch(/^\s+- (openid|email|profile)\b/m);
    expect(manifest).not.toMatch(/google/i);
  });

  it("the branch never deploys on its own", () => {
    const config = JSON.parse(read("vercel.json")) as { git: { deploymentEnabled: Record<string, boolean> } };
    expect(config.git.deploymentEnabled["feat/kudos-slack-signin"]).toBe(false);
  });
});
