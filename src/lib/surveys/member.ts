/**
 * A teammate's own surveys (the App Home and Feedback): the open rounds they were asked to answer
 * and haven't, and the ones they finished (titles and dates only, never answers). Reads only their
 * own invites and completions (with a member's session, RLS allows nothing else).
 */
import type { KudosStore } from "@/lib/data/store";
import type { Survey } from "@/lib/domain/types";
import { isRoundOpen } from "./schedule";

export interface OpenSurvey {
  roundId: string;
  surveyId: string;
  title: string;
  closesAt: Date;
  rewardPoints: number;
  anonymity: Survey["anonymity"];
}

export interface DoneSurvey {
  roundId: string;
  title: string;
  completedAt: Date;
}

export async function memberSurveys(store: KudosStore, personId: string, now: Date = new Date()): Promise<{ open: OpenSurvey[]; done: DoneSurvey[] }> {
  const [invites, completions] = await Promise.all([store.listSurveyInvites({ personId }), store.listSurveyCompletions({ personId })]);
  const roundIds = [...new Set([...invites.map((i) => i.roundId), ...completions.map((c) => c.roundId)])];
  if (roundIds.length === 0) return { open: [], done: [] };
  const rounds = await store.listSurveyRounds({ ids: roundIds });
  const surveys = new Map((await store.listSurveys({ ids: [...new Set(rounds.map((r) => r.surveyId))] })).map((s) => [s.id, s]));
  const finished = new Map(completions.map((c) => [c.roundId, c.completedAt]));
  const open = rounds
    .filter((r) => !finished.has(r.id) && isRoundOpen(r, now) && surveys.get(r.surveyId)?.status === "live")
    .sort((a, b) => a.closesAt.getTime() - b.closesAt.getTime())
    .map((r) => {
      const s = surveys.get(r.surveyId)!;
      return { roundId: r.id, surveyId: s.id, title: s.title, closesAt: r.closesAt, rewardPoints: s.rewardPoints, anonymity: s.anonymity };
    });
  const done = rounds
    .filter((r) => finished.has(r.id) && surveys.has(r.surveyId))
    .map((r) => ({ roundId: r.id, title: surveys.get(r.surveyId)!.title, completedAt: finished.get(r.id)! }))
    .sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime());
  return { open, done };
}
