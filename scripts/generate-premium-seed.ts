import { writeFileSync } from "node:fs";
import path from "node:path";
import { renderPremiumShelfSql } from "@/lib/seed/premium-shelf";

const out = path.resolve(import.meta.dirname, "..", "supabase", "migrations", "20261125000200_kudos_premium_shelf_seed.sql");
writeFileSync(out, renderPremiumShelfSql());
console.log(`Wrote ${out}`);
