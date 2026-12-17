/**
 * The e2e run's database: the throwaway local Supabase (`supabase start`) and nothing else. Every
 * connection checks the address first and refuses anything that isn't on this machine, so a test
 * can never touch the shared Supabase project or any live database.
 */
import pg from "pg";

export const DEFAULT_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Throws unless `url` points at this machine (the local Supabase or a local Postgres). */
export function assertLocalUrl(what: string, raw: string | undefined): string {
  // A value copied from an env file may still have its quotes.
  const url = raw?.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!url?.trim()) throw new Error(`${what} is not set. Start the local Supabase (npx supabase start) and export its values; see .cursor/skills/verify-kudos/SKILL.md.`);
  let host: string;
  try {
    host = new URL(url.trim()).hostname.toLowerCase();
  } catch {
    throw new Error(`${what} is not a URL.`);
  }
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to run e2e against ${what} on ${host}: only a local Supabase (localhost / 127.0.0.1) is allowed.`);
  return url.trim();
}

export function databaseUrl(): string {
  const url = assertLocalUrl("E2E_DATABASE_URL", process.env.E2E_DATABASE_URL || DEFAULT_DATABASE_URL);
  // `pg` lets the query string choose the server (?host=…), so check the server it will really use.
  const query = new URL(url).searchParams;
  if (query.has("host") || query.has("hostaddr")) throw new Error("Refusing E2E_DATABASE_URL with a host in its query string: only a local Supabase is allowed.");
  // The parameters pg itself connects with (not in @types/pg); making a Client doesn't connect.
  const { host } = (new pg.Client({ connectionString: url }) as unknown as { connectionParameters: { host: string } }).connectionParameters;
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to run e2e against the database on ${host}: only a local Supabase (localhost / 127.0.0.1) is allowed.`);
  return url;
}

/**
 * The same local database as another of the local stack's roles (they share the local password):
 * `supabase_auth_admin` owns the auth tables; `supabase_admin` is the local superuser.
 */
export function databaseUrlAs(role: "supabase_auth_admin" | "supabase_admin"): string {
  const url = new URL(databaseUrl());
  url.username = role;
  return url.toString();
}

/** Runs `work` on its own connection to the local database (as `postgres`, or `as` another local role). */
export async function withDb<T>(work: (client: pg.Client) => Promise<T>, as?: "supabase_auth_admin" | "supabase_admin"): Promise<T> {
  const client = new pg.Client({ connectionString: as ? databaseUrlAs(as) : databaseUrl() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** One query on its own connection. */
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  return withDb(async (client) => (await client.query<T>(text, params)).rows);
}

/** Where the seeded state is kept between tests (never exposed through the API: not in `public`). */
export const SNAPSHOT_SCHEMA = "e2e_snapshot";

/** Every table in `public` (base tables only), and its columns that can be written (no generated ones). */
async function publicTables(client: pg.Client): Promise<{ table: string; columns: string[] }[]> {
  const { rows } = await client.query<{ table_name: string; columns: string[] }>(
    `select c.table_name, array_agg(c.column_name::text order by c.ordinal_position) as columns
       from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.is_generated = 'NEVER'
      group by c.table_name
      order by c.table_name`,
  );
  return rows.map((r) => ({ table: r.table_name, columns: r.columns }));
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Keeps a copy of every `public` table as seeded (resetDatabase() puts it back). */
export async function snapshotDatabase(): Promise<void> {
  await withDb(async (client) => {
    const tables = await publicTables(client);
    await client.query("begin");
    await client.query(`drop schema if exists ${SNAPSHOT_SCHEMA} cascade`);
    await client.query(`create schema ${SNAPSHOT_SCHEMA}`);
    await client.query(`revoke all on schema ${SNAPSHOT_SCHEMA} from public`);
    for (const { table } of tables) {
      await client.query(`create table ${SNAPSHOT_SCHEMA}.${ident(table)} as table public.${ident(table)}`);
    }
    await client.query("commit");
  });
}

/**
 * Puts the seeded state back: every `public` table emptied and refilled from the snapshot in one
 * transaction (triggers off for it, so the append-only ledger's guards don't refuse the reset).
 * Runs before every test, so no test depends on another's leftovers or order.
 */
export async function resetDatabase(): Promise<void> {
  let as: "supabase_admin" | undefined;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await restore(as);
    } catch (error) {
      const code = (error as { code?: string }).code;
      // Switching triggers off for a transaction (session_replication_role) needs a superuser on
      // some versions of the local stack; the local superuser then does the same.
      if (code === "42501" && !as) as = "supabase_admin";
      // The previous test's after-the-response work (a DM, a follow-up write) can still be running
      // and deadlock with the truncate: it's rolled back, so try again.
      else if (code !== "40P01" || attempt >= 3) throw error;
    }
  }
}

export const STALE_SNAPSHOT_MESSAGE =
  "The database schema changed since the last e2e snapshot (a new migration?), so it can't be restored or seeded over safely. Start from a clean local database: npx supabase db reset.";

/**
 * The e2e snapshot against the current schema: "none" (no snapshot yet: a fresh database), "ok"
 * (every current `public` table and writable column is saved) or "stale" (the schema changed since).
 */
export async function snapshotState(client: pg.Client): Promise<"none" | "ok" | "stale"> {
  const tables = await publicTables(client);
  const { rows } = await client.query<{ table_name: string; column_name: string }>(`select table_name, column_name from information_schema.columns where table_schema = $1`, [SNAPSHOT_SCHEMA]);
  if (rows.length === 0) return "none";
  const saved = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  return tables.every((t) => t.columns.every((c) => saved.has(`${t.table}.${c}`))) ? "ok" : "stale";
}

async function restore(as?: "supabase_admin"): Promise<void> {
  await withDb(async (client) => {
    const tables = await publicTables(client);
    const state = await snapshotState(client);
    if (state === "none") throw new Error("No e2e snapshot yet: run the e2e seed (global setup, or npm run e2e:seed) first.");
    if (state === "stale") throw new Error(STALE_SNAPSHOT_MESSAGE);
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(`truncate table ${tables.map((t) => `public.${ident(t.table)}`).join(", ")}`);
    for (const { table, columns } of tables) {
      const list = columns.map(ident).join(", ");
      // The saved ids as they were, identity columns included (their sequences only ever move on).
      await client.query(`insert into public.${ident(table)} (${list}) overriding system value select ${list} from ${SNAPSHOT_SCHEMA}.${ident(table)}`);
    }
    await client.query("commit");
  }, as);
}
