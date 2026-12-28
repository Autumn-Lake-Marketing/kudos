import { writeFileSync } from "node:fs";
import path from "node:path";
import { renderAddedShelfSql, renderPremiumShelfSql } from "@/lib/seed/premium-shelf";

// The first file is already applied on staging: it must come out unchanged (test/db/premium-shelf-seed.test.ts).
for (const [file, sql] of [
  ["20261125000200_kudos_premium_shelf_seed.sql", renderPremiumShelfSql()],
  ["20261229000200_kudos_starter_shelf_more.sql", renderAddedShelfSql()],
] as const) {
  const out = path.resolve(import.meta.dirname, "..", "supabase", "migrations", file);
  writeFileSync(out, sql);
  console.log(`Wrote ${out}`);
}
