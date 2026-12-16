/**
 * Small helpers for the e2e database and test sign-in, for running and clicking through the app by
 * hand (`npx tsx e2e/cli.ts <command>`; .cursor/skills/verify-kudos/SKILL.md):
 *
 *   seed               the fake seed + the e2e data, and the snapshot every test starts from
 *   reset              back to that snapshot
 *   sign-in <user>     signs a test teammate in on the running app (test mode) and saves the browser
 *                      state to test-results/.auth/<user>.json, for
 *                      `npx playwright open --load-storage=test-results/.auth/<user>.json http://localhost:3000`
 *
 * Local only: every command refuses a database or Supabase that isn't on this machine.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TEST_SECRET_HEADER, TEST_USERS, testUser } from "../src/lib/test-mode";
import { BASE_URL } from "./constants";
import { resetDatabase, snapshotDatabase } from "./db";
import { seedDatabase } from "./seed";

async function signInState(who: string): Promise<void> {
  if (!testUser(who)) throw new Error(`Unknown test user "${who}". One of: ${Object.keys(TEST_USERS).join(", ")}.`);
  const secret = process.env.KUDOS_TEST_AUTH_SECRET;
  if (!secret) throw new Error("Set KUDOS_TEST_AUTH_SECRET to the value the running app was started with.");
  const response = await fetch(`${BASE_URL}/api/test-auth/sign-in`, { method: "POST", headers: { "content-type": "application/json", [TEST_SECRET_HEADER]: secret }, body: JSON.stringify({ user: who }) });
  if (response.status !== 200) throw new Error(`Test sign-in answered ${response.status}: ${await response.text()} (is the app running in test mode?)`);
  const host = new URL(BASE_URL).hostname;
  const cookies = response.headers.getSetCookie().map((line) => {
    const [pair] = line.split(";");
    const at = pair!.indexOf("=");
    return { name: pair!.slice(0, at), value: decodeURIComponent(pair!.slice(at + 1)), domain: host, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" as const };
  });
  const file = path.join("test-results", ".auth", `${who}.json`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ cookies, origins: [] }, null, 2));
  console.log(`Signed in as ${TEST_USERS[who as keyof typeof TEST_USERS].name}. Open a browser with it:\n  npx playwright open --load-storage=${file} ${BASE_URL}`);
}

async function main(): Promise<void> {
  const [command, arg] = process.argv.slice(2);
  if (command === "seed") {
    await seedDatabase();
    await snapshotDatabase();
    console.log("Seeded the local database and saved the snapshot.");
  } else if (command === "reset") {
    await resetDatabase();
    console.log("The local database is back to the seed.");
  } else if (command === "sign-in" && arg) {
    await signInState(arg);
  } else {
    console.log("Usage: npx tsx e2e/cli.ts seed | reset | sign-in <member|receiver|rewards_manager|admin|super_admin>");
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
