import { PGlite } from "@electric-sql/pglite";
import { readMigrations, readSeed } from "./migrations";
import { SLACK_OIDC, SUPABASE_STUB, signInStatements, type SignInOptions } from "./supabase-stub";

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
 * The sign-in this database's auth_email() counts: Slack since 20261213000100_kudos_slack_signin,
 * Google before it (suites that stop at, or re-apply, an older migration test that one as it was).
 */
async function currentProvider(db: PGlite): Promise<string> {
  const { rows } = await db.query<{ slack: boolean }>(
    "select coalesce(pg_get_functiondef(to_regprocedure('public.auth_email()')) like '%slack_oidc%', false) as slack",
  );
  return rows[0]?.slack ? SLACK_OIDC : "google";
}

/**
 * Create an auth user and switch the session to it, like a signed-in Supabase request. Signed in
 * the way the database's auth_email() counts (Slack: a slack_oidc identity with the directory's
 * Slack id and workspace) unless `provider` says otherwise. Returns the account id.
 */
export async function actAs(db: PGlite, email: string, options: SignInOptions = {}): Promise<string> {
  await db.exec("reset role");
  userCounter += 1;
  const id = `99999999-0000-4000-8000-${userCounter.toString().padStart(12, "0")}`;
  const provider = options.provider ?? (await currentProvider(db));
  for (const statement of signInStatements(id, email, { ...options, provider })) await db.query(statement.text, statement.values);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  await db.exec("set role authenticated");
  return id;
}

export async function actAsAnon(db: PGlite) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await db.exec("set role anon");
}

export async function actAsSuperuser(db: PGlite) {
  await db.exec("reset role");
}
