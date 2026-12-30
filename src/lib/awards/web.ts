/** Spot awards on the site (pure): who can get one, and the give form's fields. */
import type { Person } from "@/lib/domain/types";
import { awardMessageProblem, isCountedPerson } from "./rules";

export { webEmoji } from "./emoji";

/** Who can get an award from `giver` on the site: counted teammates other than themselves, by name. */
export function awardRecipients(people: readonly Person[], giverId: string): Person[] {
  return people
    .filter((p) => isCountedPerson(p) && p.id !== giverId)
    .sort((a, b) => (a.realName ?? a.displayName).localeCompare(b.realName ?? b.displayName));
}

/** The give form's fields (the giver always comes from the sign-in, never the form). */
export function parseGiveForm(fields: { awardId: string; recipientId: string; message: string }, giverId: string): { ok: true } | { ok: false; message: string } {
  if (!fields.awardId) return { ok: false, message: "Pick an award." };
  if (!fields.recipientId) return { ok: false, message: "Pick who gets it." };
  if (fields.recipientId === giverId) return { ok: false, message: "You can't give an award to yourself. Pick a teammate instead." };
  const problem = awardMessageProblem(fields.message);
  return problem ? { ok: false, message: `${problem}.` } : { ok: true };
}
