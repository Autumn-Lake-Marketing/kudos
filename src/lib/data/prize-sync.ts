/**
 * How an edited list of denominations or variants maps onto the saved rows. A row's identity is
 * its key (the amount, or size + color), which never changes: rows are matched by key only, a
 * new key becomes a new row (or reactivates a retired one), and rows whose key is gone are
 * deactivated, never deleted (old redemptions point at them). Because no update ever changes a
 * key, saving can't collide with the database's unique (prize, amount) / (prize, size, color).
 */
export interface ChildSync<I> {
  update: { id: string; input: I; sortOrder: number }[];
  insert: { input: I; sortOrder: number }[];
  deactivate: string[];
}

export function syncChildren<T extends { id: string }, I>(
  existing: T[],
  inputs: I[],
  existingKey: (row: T) => string,
  inputKey: (input: I) => string,
): ChildSync<I> {
  const byKey = new Map(existing.map((row) => [existingKey(row), row]));
  const plan: ChildSync<I> = { update: [], insert: [], deactivate: [] };
  const matched = new Set<string>();
  inputs.forEach((input, sortOrder) => {
    const row = byKey.get(inputKey(input));
    if (row && !matched.has(row.id)) {
      matched.add(row.id);
      plan.update.push({ id: row.id, input, sortOrder });
    } else {
      plan.insert.push({ input, sortOrder });
    }
  });
  plan.deactivate = existing.filter((row) => !matched.has(row.id)).map((row) => row.id);
  return plan;
}

export const denominationKey = (d: { valueCents: number }) => String(d.valueCents);
export const variantKey = (v: { size: string; color: string }) => `${v.size.trim().toLowerCase()}|${v.color.trim().toLowerCase()}`;

/**
 * The stock to save. If the admin left the field as it was when the form loaded, keep the
 * current value (requests may have reserved units since); otherwise save what they typed.
 */
export function stockToSave<S extends number | null>(input: { stock: S; stockWas?: S }, sameRow: boolean, current: S): S {
  return sameRow && input.stockWas !== undefined && input.stock === input.stockWas ? current : input.stock;
}
