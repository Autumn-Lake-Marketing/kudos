/**
 * How reward ledger entries are described to admins (Admin → Points and the ledger CSV): a survey
 * reward is "Survey reward: <survey title>", an award "Award: <award name>" and a challenge
 * "Challenge reward: <challenge title>" and a celebration "Celebration reward: Birthday 2026" (or
 * "Work anniversary 2026"). The entry itself only says what it's for (a survey round,
 * a grant or a claim) and how many points (anonymity rule 3); the title is looked up from that.
 */
import type { KudosStore } from "@/lib/data/store";
import type { LedgerEntry, RewardSource } from "@/lib/domain/types";

export const REWARD_SOURCE_LABELS: Record<RewardSource, string> = {
  survey: "Survey reward",
  award: "Award",
  challenge: "Challenge reward",
  celebration: "Celebration reward",
};

/**
 * "Survey reward: Team pulse", "Award: Culture Champion", "Challenge reward: Step challenge" (or
 * the plain label when the title can't be read). `titles`: by source id (a round, grant or claim).
 */
export function rewardLabel(e: Pick<LedgerEntry, "source" | "sourceId">, titles: ReadonlyMap<string, string>): string {
  const label = REWARD_SOURCE_LABELS[e.source ?? "survey"] ?? "Reward";
  const title = e.sourceId ? titles.get(e.sourceId) : undefined;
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
  const grantIds = [...new Set(rewards.filter((e) => e.source === "award" && e.sourceId).map((e) => e.sourceId!))];
  const claimIds = [...new Set(rewards.filter((e) => e.source === "challenge" && e.sourceId).map((e) => e.sourceId!))];
  try {
    if (grantIds.length > 0) {
      const grants = await store.listAwardGrants({ ids: grantIds });
      const awards = new Map((await store.listAwards({ includeArchived: true })).map((a) => [a.id, a.name]));
      for (const g of grants) {
        const name = awards.get(g.awardId);
        if (name) titles.set(g.id, name);
      }
    }
    if (claimIds.length > 0) {
      const claims = await store.listChallengeClaims({ ids: claimIds });
      const challenges = claims.length ? new Map((await store.listChallenges({ ids: [...new Set(claims.map((c) => c.challengeId))] })).map((c) => [c.id, c.title])) : new Map<string, string>();
      for (const c of claims) {
        const title = challenges.get(c.challengeId);
        if (title) titles.set(c.id, title);
      }
    }
  } catch {
    // Before the awards and challenges migration (or a read that failed): the plain label.
  }
  const celebrationIds = [...new Set(rewards.filter((e) => e.source === "celebration" && e.sourceId).map((e) => e.sourceId!))];
  try {
    if (celebrationIds.length > 0) {
      for (const r of await store.listCelebrationRewards({ ids: celebrationIds })) titles.set(r.id, `${r.kind === "birthday" ? "Birthday" : "Work anniversary"} ${r.year}`);
    }
  } catch {
    // Before the celebrations migration (or a read that failed): the plain label.
  }
  for (const e of rewards) out.set(e.id, rewardLabel(e, titles));
  return out;
}
