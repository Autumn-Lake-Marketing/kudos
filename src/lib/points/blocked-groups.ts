/**
 * Blocked gift card groups (settings.blocked_gift_card_groups), pure: groups of gift cards the shop
 * never offers. Food and drink is blocked by default: its restaurants aren't kosher. Blocking a
 * group archives its cards (kudos_set_gift_card_group_block()), the Tremendous sync adds and shows
 * none of them (planCatalogSync()), and the admin actions refuse to publish one.
 */
import type { Prize } from "@/lib/domain/types";
import { groupLabel } from "@/lib/fulfillment/tremendous/catalog-items";

export const DEFAULT_BLOCKED_GIFT_CARD_GROUPS: readonly string[] = ["food_and_drink"];

/** A group as stored on a card and in the settings (a-z, 0-9 and _, up to 60). */
export function isGiftCardGroupId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9_]{1,60}$/.test(value);
}

export function isBlockedGroup(group: string | null | undefined, blocked: readonly string[]): boolean {
  return Boolean(group) && blocked.includes(group!);
}

/** Why a card of a blocked group can't go in the shop. */
export function blockedGroupText(group: string): string {
  return `${groupLabel(group)} gift cards are blocked, so this one can't go in the shop. An admin can unblock the group on Admin → Prizes.`;
}

export interface GroupRow {
  id: string;
  label: string;
  blocked: boolean;
  /** Its cards that aren't archived (they'd be archived by blocking it). */
  active: number;
  archived: number;
}

/** Every group with a gift card in it (archived ones too), and every blocked group, A to Z. */
export function giftCardGroupRows(prizes: readonly Pick<Prize, "type" | "giftCardGroup" | "isArchived">[], blocked: readonly string[]): GroupRow[] {
  const rows = new Map<string, GroupRow>();
  const row = (id: string) => {
    if (!rows.has(id)) rows.set(id, { id, label: groupLabel(id), blocked: blocked.includes(id), active: 0, archived: 0 });
    return rows.get(id)!;
  };
  for (const id of blocked) row(id);
  for (const p of prizes) {
    if (p.type !== "gift_card" || !p.giftCardGroup) continue;
    if (p.isArchived) row(p.giftCardGroup).archived += 1;
    else row(p.giftCardGroup).active += 1;
  }
  return [...rows.values()].sort((a, b) => a.label.localeCompare(b.label));
}
