import { randomBytes } from "node:crypto";
import pg from "pg";
import { readMigrations } from "../db/migrations";
import { SUPABASE_STUB } from "../db/supabase-stub";

/**
 * A real, multi-connection Postgres for the concurrency tests (PGlite has one connection, so
 * "concurrent" calls there run one after the other and never wait on each other's locks).
 *
 * KUDOS_TEST_DATABASE_URL points at a server we may create and drop databases on (CI runs a
 * postgres:16 service; locally any throwaway Postgres). Each suite gets its own fresh database
 * with the Supabase stub and every migration applied, and drops it at the end. Without the
 * variable the suite is skipped with a message saying how to run it.
 */
export const TEST_DATABASE_URL = process.env.KUDOS_TEST_DATABASE_URL?.trim() || null;

export const SKIP_MESSAGE =
  "Skipping the multi-connection Postgres tests: set KUDOS_TEST_DATABASE_URL to a throwaway Postgres (CI sets it; see the README).";

export interface TestDatabase {
  pool: pg.Pool;
  /** A dedicated connection acting as the service role (for step-by-step transactions). */
  connect(): Promise<pg.PoolClient>;
  /** One statement as the service role on its own connection. */
  service<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]): Promise<pg.QueryResult<T>>;
  close(): Promise<void>;
}

/** `before`: stop at that migration file (a suite covering an earlier migration on its own). */
export async function createTestDatabase(options: { before?: string } = {}): Promise<TestDatabase> {
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL! });
  await admin.connect();
  const name = `kudos_test_${randomBytes(6).toString("hex")}`;
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = new URL(TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  const setup = new pg.Client({ connectionString: url.toString() });
  await setup.connect();
  await setup.query(SUPABASE_STUB);
  for (const m of readMigrations()) {
    if (m.file === options.before) break;
    await setup.query(m.sql);
  }
  await setup.end();

  const pool = new pg.Pool({ connectionString: url.toString(), max: 16 });
  // Every pooled connection acts as the Slack integration / server actions do.
  pool.on("connect", (client) => void client.query("set role service_role"));

  return {
    pool,
    connect: async () => {
      const client = await pool.connect();
      await client.query("set role service_role");
      return client;
    },
    service: async (text, params) => {
      const client = await pool.connect();
      try {
        await client.query("set role service_role");
        return await client.query(text, params);
      } finally {
        client.release();
      }
    },
    close: async () => {
      // pool.end() resolves before its clients have hung up. Wait for every one ('remove' fires
      // once a client has ended), so the forced drop below never cuts a live session: that
      // FATAL 57P01 would come back through the pool as an unhandled error (seen on CI).
      const open = pool.totalCount;
      let removed = 0;
      const allGone = new Promise<void>((resolve) => {
        if (open === 0) resolve();
        pool.on("remove", () => {
          if ((removed += 1) >= open) resolve();
        });
      });
      await pool.end();
      await allGone;
      const drop = new pg.Client({ connectionString: TEST_DATABASE_URL! });
      await drop.connect();
      await drop.query(`drop database if exists ${name} with (force)`);
      await drop.end();
    },
  };
}
