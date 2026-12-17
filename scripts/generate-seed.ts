import { writeFileSync } from "node:fs";
import path from "node:path";
import { renderSeedSql } from "@/lib/seed/seed-sql";

const out = path.resolve(import.meta.dirname, "..", "supabase", "seed.sql");
writeFileSync(out, renderSeedSql());
console.log(`Wrote ${out}`);
