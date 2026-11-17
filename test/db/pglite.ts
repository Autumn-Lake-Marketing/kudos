import { PGlite } from "@electric-sql/pglite";
import { readMigrations, readSeed } from "./migrations";
import { SUPABASE_STUB } from "./supabase-stub";

/**
 * A database with every migration applied (and the seed, if asked). `before`: stop at that
 * migration file, for a suite that covers an earlier migration on its own (the database as it was
 * before a later one changed the same tables).
 */
export async function createDatabase(options: { seed?: boolean; before?: string } = {}): Promise<PGlite> {
  const db = await PGlite.create();
  await db.exec(SUPABASE_STUB);
  const migrations = readMigrations();
  if (options.before && !migrations.some((m) => m.file === options.before)) throw new Error(`No migration ${options.before}`);
  for (const m of migrations) {
    if (m.file === options.before) break;
    await db.exec(m.sql);
  }
  if (options.seed) await db.exec(readSeed());
  return db;
}

let userCounter = 0;

/**
 * Create an auth user and switch the session to it, like a signed-in Supabase request. Signed in
 * with Google unless `provider` says otherwise.
 */
export async function actAs(db: PGlite, email: string, options: { confirmed?: boolean; provider?: string } = {}) {
  await db.exec("reset role");
  userCounter += 1;
  const id = `99999999-0000-4000-8000-${userCounter.toString().padStart(12, "0")}`;
  const provider = options.provider ?? "google";
  await db.query("insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values ($1, $2, $3, $4)", [
    id,
    email,
    options.confirmed === false ? null : new Date().toISOString(),
    JSON.stringify({ provider, providers: [provider] }),
  ]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec("set role authenticated");
}

export async function actAsAnon(db: PGlite) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.exec("set role anon");
}

export async function actAsSuperuser(db: PGlite) {
  await db.exec("reset role");
}
