/**
 * Once per run, before any spec: refuse anything that isn't the local Supabase, seed it (the fake
 * seed plus the e2e data, e2e/seed.ts) and keep a snapshot that every test starts from.
 */
import { assertLocalUrl, databaseUrl, snapshotDatabase } from "./db";
import { seedDatabase } from "./seed";

export default async function globalSetup(): Promise<void> {
  assertLocalUrl("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
  databaseUrl();
  await seedDatabase();
  await snapshotDatabase();
}
