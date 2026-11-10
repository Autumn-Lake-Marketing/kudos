import { describe, expect, it } from "vitest";
import { denominationKey, stockToSave, syncChildren, variantKey } from "./prize-sync";

const denom = (id: string, valueCents: number) => ({ id, valueCents });

describe("syncChildren", () => {
  it("retyping $10/$25 as $25/$50 keeps the $25 row, adds $50 and retires $10 (no unique clash)", () => {
    const existing = [denom("A", 1000), denom("B", 2500)];
    const plan = syncChildren(existing, [{ id: "A", valueCents: 2500 }, { id: "B", valueCents: 5000 }], denominationKey, denominationKey);
    expect(plan).toEqual({
      update: [{ id: "B", input: { id: "A", valueCents: 2500 }, sortOrder: 0 }],
      insert: [{ input: { id: "B", valueCents: 5000 }, sortOrder: 1 }],
      deactivate: ["A"],
    });
  });

  it("renaming S/Red to M/Red reactivates a retired M/Red instead of colliding with it", () => {
    const existing = [
      { id: "S", size: "S", color: "Red" },
      { id: "M-old", size: "M", color: "Red" },
    ];
    const plan = syncChildren(existing, [{ id: "S", size: "M", color: "red" }], variantKey, variantKey);
    expect(plan.update).toEqual([{ id: "M-old", input: { id: "S", size: "M", color: "red" }, sortOrder: 0 }]);
    expect(plan.deactivate).toEqual(["S"]);
  });

  it("never asks to change a saved row's key", () => {
    const existing = [denom("a", 500), denom("b", 1000), denom("c", 2500), denom("d", 5000)];
    const inputs = [5000, 1000, 1500, 2500, 7500].map((v, i) => ({ id: ["d", "a", "b", "x", "c"][i], valueCents: v }));
    const plan = syncChildren(existing, inputs, denominationKey, denominationKey);
    for (const u of plan.update) expect(existing.find((r) => r.id === u.id)!.valueCents).toBe(u.input.valueCents);
    expect(new Set(plan.update.map((u) => u.id)).size).toBe(plan.update.length);
    expect(plan.insert.map((i) => i.input.valueCents)).toEqual([1500, 7500]);
    expect(plan.deactivate).toEqual(["a"]);
  });
});

describe("stockToSave", () => {
  it("keeps the current stock when the admin didn't touch the field", () => {
    expect(stockToSave({ stock: 5, stockWas: 5 }, true, 3)).toBe(3);
    expect(stockToSave({ stock: 8, stockWas: 5 }, true, 3)).toBe(8);
    // A different row (matched by key) or a form without the field: save what was typed.
    expect(stockToSave({ stock: 5, stockWas: 5 }, false, 3)).toBe(5);
    expect(stockToSave({ stock: 5 }, true, 3)).toBe(5);
    expect(stockToSave<number | null>({ stock: null, stockWas: null }, true, 2)).toBe(2);
  });
});
