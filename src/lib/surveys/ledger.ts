/**
 * How reward ledger entries are described to admins (Admin → Points and the ledger CSV): a survey
 * reward is "Survey reward: <survey title>". The entry itself only says which round and how many
 * points (anonymity rule 3); the title is looked up from the round.
 */
import type { KudosStore } from "@/lib/data/store";
import type { LedgerEntry, RewardSource } from "@/lib/domain/types";

export const REWARD_SOURCE_LABELS: Record<RewardSource, string> = { survey: "Survey reward", award: "Award", challenge: "Challenge reward" };

/** "Survey reward: Team pulse" (or "Survey reward" when the title can't be read). */
export function rewardLabel(e: Pick<LedgerEntry, "source" | "sourceId">, surveyTitleByRound: ReadonlyMap<string, string>): string {
  const label = REWARD_SOURCE_LABELS[e.source ?? "survey"] ?? "Reward";
  const title = e.source === "survey" && e.sourceId ? surveyTitleByRound.get(e.sourceId) : undefined;
  return title ? `${label}: ${title}` : label;
}

/** Labels for the reward entries among `entries`, by entry id (reads only their rounds and surveys). */
export async function rewardLabels(store: KudosStore, entries: readonly LedgerEntry[]): Promise<Map<string, string>> {
  const rewards = entries.filter((e) => e.kind === "reward");
  const out = new Map<string, string>();
  if (rewards.length === 0) return out;
  const roundIds = [...new Set(rewards.filter((e) => e.source === "survey" && e.sourceId).map((e) => e.sourceId!))];
  const titles = new Map<string, string>();
  try {
    const rounds = roundIds.length ? await store.listSurveyRounds({ ids: roundIds }) : [];
    const surveys = rounds.length ? await store.listSurveys({ ids: [...new Set(rounds.map((r) => r.surveyId))] }) : [];
    const byId = new Map(surveys.map((s) => [s.id, s.title]));
    for (const r of rounds) {
      const title = byId.get(r.surveyId);
      if (title) titles.set(r.id, title);
    }
  } catch {
    // Before the surveys migration (or a read that failed): the plain label.
  }
  for (const e of rewards) out.set(e.id, rewardLabel(e, titles));
  return out;
}
