/**
 * Giving (or taking) the same points to many people at once: the words the form previews and
 * the action reports. Pure, shared by the client form and the server action.
 */

const peopleText = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
const pointsText = (n: number) => `${Math.abs(n).toLocaleString("en-US")} ${Math.abs(n) === 1 ? "point" : "points"}`;

/** A whole number other than zero ("+25", "-10", "25"), or null. */
export function parseBulkAmount(value: string): number | null {
  const t = value.trim().replace(/^\+/, "");
  if (!/^-?\d{1,7}$/.test(t)) return null;
  const n = Number(t);
  return n === 0 ? null : n;
}

/** "Added 25 points to 6 people." / "Removed 10 points from 1 person." */
export function bulkResultMessage(amount: number, people: number): string {
  return amount > 0 ? `Added ${pointsText(amount)} to ${peopleText(people)}.` : `Removed ${pointsText(amount)} from ${peopleText(people)}.`;
}

/** "Add 25 points to each of 6 people: 150 points in all." */
export function bulkPreview(amount: number, people: number): string {
  const each = people === 1 ? "" : "each of ";
  const total = `${pointsText(amount * people)} in all`;
  return amount > 0 ? `Add ${pointsText(amount)} to ${each}${peopleText(people)}: ${total}.` : `Take ${pointsText(amount)} from ${each}${peopleText(people)}: ${total}.`;
}
