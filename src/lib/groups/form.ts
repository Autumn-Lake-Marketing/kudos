/**
 * Groups (Admin > People > Groups), pure: the form's fields and who can be in a group (counted
 * teammates: active, not a guest, not a bot; kudos_save_group() and its trigger check the same).
 */
import type { GroupInput } from "@/lib/data/store";
import type { KudosGroup, Person } from "@/lib/domain/types";
import { isCountedPerson } from "@/lib/awards/rules";

export const MAX_GROUP_NAME = 60;

/** People an admin can put in a group (or pick as an award giver), by name. */
export function pickablePeople(people: readonly Person[]): Person[] {
  return people.filter((p) => isCountedPerson(p)).sort((a, b) => (a.realName ?? a.displayName).localeCompare(b.realName ?? b.displayName));
}

/** The group form: a name and the ticked people (ids). */
export function parseGroupForm(fields: { name: string; memberIds: readonly string[] }, people: readonly Person[]): { ok: true; input: GroupInput } | { ok: false; message: string } {
  const name = fields.name.trim();
  if ([...name].length < 1 || [...name].length > MAX_GROUP_NAME) return { ok: false, message: "Give the group a name (up to 60 characters)." };
  const allowed = new Set(pickablePeople(people).map((p) => p.id));
  const memberIds = [...new Set(fields.memberIds)];
  if (memberIds.some((id) => !allowed.has(id))) return { ok: false, message: "Someone you picked left or isn't a teammate anymore. Reload the page and try again." };
  return { ok: true, input: { name, memberIds } };
}

/** The ids of the groups a person is in. */
export function groupIdsOf(groups: readonly Pick<KudosGroup, "id" | "memberIds">[], personId: string): string[] {
  return groups.filter((g) => g.memberIds.includes(personId)).map((g) => g.id);
}

/** "Sales, Ops" for a list of group ids (unknown ids are left out). */
export function groupNames(groups: readonly Pick<KudosGroup, "id" | "name">[], ids: readonly string[]): string {
  const byId = new Map(groups.map((g) => [g.id, g.name]));
  return ids.map((id) => byId.get(id)).filter(Boolean).join(", ");
}
