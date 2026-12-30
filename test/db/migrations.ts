import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const SUPABASE_DIR = path.resolve(import.meta.dirname, "..", "..", "supabase");

/** All migration files in apply order, with their SQL. */
export function readMigrations(): { file: string; sql: string }[] {
  const dir = path.join(SUPABASE_DIR, "migrations");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => ({ file, sql: readFileSync(path.join(dir, file), "utf8") }));
}

export function readSeed(): string {
  return readFileSync(path.join(SUPABASE_DIR, "seed.sql"), "utf8");
}

/** Strip SQL line comments so commented-out statements never count. */
export function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}
