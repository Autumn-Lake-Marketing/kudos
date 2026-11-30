import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { aggregatesCsv, peopleCsv } from "@/lib/surveys/results";

export const dynamic = "force-dynamic";

/**
 * A round's results as CSV (admins). Anonymity rule 6: an anonymous survey exports totals only
 * (and only once its results unlocked); `?view=people` (one row per person) is for attributed
 * surveys only.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Forbidden", { status: 403 });
    throw error;
  }
  const { id } = await params;
  const url = new URL(request.url);
  const roundId = url.searchParams.get("round") ?? "";
  const store = await getUserStore();
  const [survey, round] = await Promise.all([store.getSurvey(id), store.getSurveyRound(roundId)]);
  if (!survey || !round || round.surveyId !== survey.id) return new Response("Not found", { status: 404 });
  const results = await store.surveyResults(round.id);
  if (results.locked) return new Response("These results are locked: an anonymous round shows totals only after it closes with enough answers.", { status: 409 });
  const people = url.searchParams.get("view") === "people";
  if (people && survey.anonymity !== "attributed") return new Response("An anonymous survey exports totals only.", { status: 403 });
  const csv = people ? peopleCsv(survey, results, await store.listPeople()) : aggregatesCsv(results);
  const name = `kudos-survey-${round.roundKey.replace(/[^A-Za-z0-9-]+/g, "-")}-${people ? "answers" : "totals"}.csv`;
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
