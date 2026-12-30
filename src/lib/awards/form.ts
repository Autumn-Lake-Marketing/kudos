/**
 * The award editor's fields (Admin > Recognition > Spot awards, super admins and owners), pure.
 * With points off the points field isn't shown: the saved points are kept (a new award has none).
 */
import type { Award, Person } from "@/lib/domain/types";
import { pickablePeople } from "@/lib/groups/form";
import { awardProblem, isAwardPeriod, MAX_AWARD_BUDGET, MAX_AWARD_POINTS, type AwardInput } from "./rules";

const WHOLE = /^\d+$/;

export function parseAwardForm(
  fields: { name: string; emoji: string; description: string; points: string | null; budgetCount: string; period: string; active: boolean; giverIds: readonly string[] },
  context: { people: readonly Person[]; pointsEnabled: boolean; existing: Pick<Award, "points"> | null },
): { ok: true; input: AwardInput } | { ok: false; message: string } {
  let points = context.existing?.points ?? 0;
  if (context.pointsEnabled && fields.points !== null) {
    const raw = fields.points.trim() || "0";
    if (!WHOLE.test(raw) || Number(raw) > MAX_AWARD_POINTS) return { ok: false, message: "Points are a whole number from 0 to 100,000 (0 = recognition only)." };
    points = Number(raw);
  }
  const budgetRaw = fields.budgetCount.trim();
  if (budgetRaw && (!WHOLE.test(budgetRaw) || Number(budgetRaw) < 1 || Number(budgetRaw) > MAX_AWARD_BUDGET)) {
    return { ok: false, message: "The limit is a whole number of awards from 1 to 1,000 per period, or empty for no limit." };
  }
  if (!isAwardPeriod(fields.period)) return { ok: false, message: "Pick how often the limit resets." };
  const allowed = new Set(pickablePeople(context.people).map((p) => p.id));
  const giverIds = [...new Set(fields.giverIds)];
  if (giverIds.some((id) => !allowed.has(id))) return { ok: false, message: "Someone you picked left or isn't a teammate anymore. Reload the page and try again." };
  const input: AwardInput = {
    name: fields.name.trim(),
    emoji: fields.emoji.trim(),
    description: fields.description.trim(),
    points,
    budgetCount: budgetRaw ? Number(budgetRaw) : null,
    period: fields.period,
    active: fields.active,
    giverIds,
  };
  const problem = awardProblem(input);
  return problem ? { ok: false, message: `${problem}.` } : { ok: true, input };
}
