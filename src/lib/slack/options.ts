/**
 * The options Slack loads for the Give kudos form's one points field (an external_select:
 * block `points`, action `value`). Slack asks when it's opened and on each character typed, so
 * this is read-only and quick: the giver's giving (their role from the database, never the
 * payload), their allowance left, the people picked so far. Nothing is written and nothing typed
 * is logged. Answers `{ options }` (at most 100).
 */
import { appTimezone } from "@/lib/config";
import type { KudosStore } from "@/lib/data/store";
import { centsForPoints } from "@/lib/points/amounts";
import { pointsChoices, pointsOptionLabel } from "@/lib/points/entry";
import { givingAllowance, givingFor } from "@/lib/points/service";
import { KUDOS_MODAL_CALLBACK_ID } from "./ids";
import { MAX_RECIPIENTS, POINTS_BLOCK_ID, RECIPIENTS_BLOCK_ID } from "./views";

export interface SlackOption {
  text: { type: "plain_text"; text: string; emoji: true };
  value: string;
}

export interface BlockSuggestionPayload {
  type?: string;
  action_id?: string;
  block_id?: string;
  /** What was typed ("" when the menu was just opened). */
  value?: string;
  user?: { id?: string };
  view?: { callback_id?: string; state?: { values?: Record<string, Record<string, { selected_users?: string[] }>> } };
}

const option = (label: string, value: string): SlackOption => ({ text: { type: "plain_text", text: label, emoji: true }, value });
const NO_POINTS: SlackOption[] = [option(pointsOptionLabel(0, { presets: [], dollarsPerPoint: 0, showDollars: false }), "0")];

export async function pointsFieldOptions(store: KudosStore, payload: BlockSuggestionPayload): Promise<{ options: SlackOption[] }> {
  // Only the kudos form's points field; anything else gets nothing.
  if (payload.type !== "block_suggestion" || payload.block_id !== POINTS_BLOCK_ID || payload.action_id !== "value") return { options: [] };
  if (payload.view?.callback_id !== undefined && payload.view.callback_id !== KUDOS_MODAL_CALLBACK_ID) return { options: [] };
  const userId = payload.user?.id;
  if (!userId) return { options: [] };

  const settings = await store.getSettings();
  // Points off: kudos without points only (the form shouldn't even have the field).
  if (!settings.pointsEnabled) return { options: NO_POINTS };
  const person = (await store.getPeopleBySlackIds([userId]))[0];
  if (!person || !person.isActive || person.isGuest || person.isBot) return { options: NO_POINTS };
  const giving = await givingFor(store, person.id, settings);
  if (!giving.canGive) return { options: NO_POINTS };
  const allowance = await givingAllowance(store, person.id, giving, new Date(), appTimezone());
  const picked = payload.view?.state?.values?.[RECIPIENTS_BLOCK_ID]?.value?.selected_users;
  const recipients = Array.isArray(picked) ? Math.min(picked.length, MAX_RECIPIENTS) : 0;
  const superAdmin = giving.unlimited === true;
  const choices = pointsChoices({
    query: typeof payload.value === "string" ? payload.value.slice(0, 50) : "",
    presets: settings.pointOptions,
    remaining: allowance.remaining,
    unlimited: superAdmin,
    recipients,
    dollarsPerPoint: settings.dollarsPerPoint,
    showDollars: superAdmin && centsForPoints(1, settings.dollarsPerPoint) !== null,
  });
  return { options: choices.map((c) => option(c.label, c.value)) };
}
