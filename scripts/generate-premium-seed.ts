import { writeFileSync } from "node:fs";
import path from "node:path";
import { SHELF_MIGRATIONS } from "@/lib/seed/premium-shelf";

// The first two files are already applied on staging: they must come out unchanged (test/db/premium-shelf-seed.test.ts).
for (const [file, render] of Object.entries(SHELF_MIGRATIONS)) {
  const out = path.resolve(import.meta.dirname, "..", "supabase", "migrations", file);
  writeFileSync(out, render());
  console.log(`Wrote ${out}`);
}
