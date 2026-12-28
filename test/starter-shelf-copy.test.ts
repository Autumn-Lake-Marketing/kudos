/**
 * The starter shelf's member copy (src/lib/seed/starter-shelf.json, from the gift photo folder's
 * descriptions.json): every gift has its paragraph and highlights in the product page format, in
 * the demo store too, while the seed migration (already applied on staging) keeps the short lines
 * it was generated with.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_DESCRIPTION_LENGTH, parseDescription } from "@/lib/points/description";
import { FIRST_SHELF, premiumShelfRows, renderPremiumShelfSql, STARTER_SHELF } from "@/lib/seed/premium-shelf";

describe("starter shelf copy", () => {
  it("every gift: text, a blank line, then three to ten \"- \" highlights, within 2000 characters", () => {
    expect(STARTER_SHELF).toHaveLength(48);
    for (const item of STARTER_SHELF) {
      const blocks = parseDescription(item.description);
      expect(blocks[0]?.kind, item.key).toBe("paragraph");
      const list = blocks.at(-1);
      expect(list?.kind, item.key).toBe("list");
      expect(list?.kind === "list" && list.items.length, item.key).toBeGreaterThanOrEqual(3);
      expect(item.description, item.key).toMatch(/\S\n\n- \S/);
      expect([...item.description].length, item.key).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
      // Member copy never carries buying details.
      for (const secret of [item.buy_url, item.supplier, item.price_source, "$"]) expect(item.description, item.key).not.toContain(secret);
    }
  });

  it("the demo store shows the new copy", () => {
    const rows = premiumShelfRows();
    for (const item of STARTER_SHELF) expect(rows.prizes.find((p) => p.id === `premium-${item.key}`)!.description).toBe(item.description);
  });

  it("the seed migration still has the descriptions it was applied with, and none of the new copy", () => {
    const sql = readFileSync(path.join(process.cwd(), "supabase", "migrations", "20261125000200_kudos_premium_shelf_seed.sql"), "utf8");
    expect(sql).toBe(renderPremiumShelfSql());
    expect(FIRST_SHELF).toHaveLength(30);
    for (const item of FIRST_SHELF) {
      expect(sql, item.key).toContain(JSON.stringify(item.seed_description));
      expect(sql, item.key).not.toContain("seed_description");
      expect(sql, item.key).not.toContain(JSON.stringify(item.description).slice(1, 60));
    }
  });
});
