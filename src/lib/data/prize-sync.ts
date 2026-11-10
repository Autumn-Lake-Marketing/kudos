/**
 * How an edited list of denominations or variants maps onto the saved rows. Rows are never
 * deleted (old redemptions point at them): unmatched rows are deactivated, and a new entry with
 * the same amount / size + color as an old row reactivates that row instead of clashing with it.
 */
export interface ChildSync<I> {
  update: { id: string; input: I; sortOrder: number }[];
  insert: { input: I; sortOrder: number }[];
  deactivate: string[];
}

export function syncChildren<T extends { id: string }, I extends { id?: string }>(
  existing: T[],
  inputs: I[],
  existingKey: (row: T) => string,
  inputKey: (input: I) => string,
): ChildSync<I> {
  const unmatched = new Map(existing.map((row) => [row.id, row]));
  const plan: ChildSync<I> = { update: [], insert: [], deactivate: [] };
  inputs.forEach((input, sortOrder) => {
    let match = input.id ? unmatched.get(input.id) : undefined;
    if (!match) match = [...unmatched.values()].find((row) => existingKey(row) === inputKey(input));
    if (match) {
      unmatched.delete(match.id);
      plan.update.push({ id: match.id, input, sortOrder });
    } else {
      plan.insert.push({ input, sortOrder });
    }
  });
  plan.deactivate = [...unmatched.keys()];
  return plan;
}

export const denominationKey = (d: { valueCents: number }) => String(d.valueCents);
export const variantKey = (v: { size: string; color: string }) => `${v.size.trim().toLowerCase()}|${v.color.trim().toLowerCase()}`;
