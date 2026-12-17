import { isOwner, type OwnerEmails } from "@/lib/auth/allowlist";
import { formatBirthday, formatStartDate } from "@/lib/celebrations/dates";
import { prefsMap, prefsOf } from "@/lib/celebrations/prefs";
import type { KudosStore } from "@/lib/data/store";
import type { ExportDataset, Kudos, Person, Settings, Survey, SurveyResults, SurveyRound } from "@/lib/domain/types";
import { EXPORT_COLUMNS, kudosRowBuilder } from "@/lib/analytics/export";
import { LEDGER_COLUMNS, REDEMPTION_COLUMNS, ledgerRowBuilder, names, redemptionRowBuilder } from "@/lib/analytics/points-export";
import { kudosInSegment, personInSegment, resolveSegment, type ResolvedSegment } from "@/lib/analytics/segments";
import { countedRole } from "@/lib/points/giving";
import { rewardLabels } from "@/lib/surveys/ledger";
import { aggregateRows, valueText } from "@/lib/surveys/results";
import { resultsLock } from "@/lib/surveys/rules";
import { toIsoDate, zonedDate } from "@/lib/time/zoned";
import type { ReportRequest } from "./params";
import { type Cell, DATASET_LABELS, type Sheet } from "./types";

export interface ReportContext {
  store: KudosStore;
  settings: Settings;
  timeZone: string;
  /** The owners (admin_allowlist, getOwnerEmails()): their role column says "owner". */
  owners: OwnerEmails;
}

/** The redemptions sheet: today's redemptions CSV without the tracking link (no links in the report). */
export const REPORT_REDEMPTION_COLUMNS = REDEMPTION_COLUMNS.filter((c) => c !== "tracking_url");

export const SURVEY_COLUMNS = [
  "survey",
  "survey_kind",
  "anonymity",
  "round",
  "round_opened",
  "round_closed",
  "results",
  "row_type",
  "question_number",
  "question",
  "question_type",
  "category",
  "answer",
  "count",
  "answered",
  "completed",
  "person",
  "person_email",
  "submitted_at_utc",
] as const;

export const SURVEY_NOTE =
  "Anonymous surveys: totals only, for rounds that are closed and have enough responses (locked rounds show no numbers); a segment never applies to them, because their responses have no person. Attributed surveys: totals for the whole round, and each person's answers (filtered by the segment).";

const inWindow = (d: Date | null | undefined, window: ReportRequest["window"]) => !!d && (window === null || (d >= window.start && d < window.end));
const localDate = (d: Date | null | undefined, timeZone: string) => (d ? toIsoDate(zonedDate(d, timeZone)) : null);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * Builds the sheets asked for, with the admin's own store (RLS: admins read all of it; survey
 * results only through kudos_survey_results()). Points off: no points columns, and the ledger and
 * redemptions are never built (parseReportRequest() refuses them).
 */
export async function buildReport(ctx: ReportContext, request: ReportRequest): Promise<{ sheets: Sheet[]; segment: ResolvedSegment }> {
  const { store } = ctx;
  const [people, groups, segments] = await Promise.all([store.listPeople(), store.listGroups(), request.segment.kind === "segment" ? store.listSegments() : Promise.resolve([])]);
  const segment = resolveSegment(request.segment, { segments, groups, people });
  const sheets: Sheet[] = [];
  for (const dataset of request.datasets) sheets.push(...(await buildSheet(dataset, ctx, request, { people, groups, segment })));
  return { sheets, segment };
}

interface Shared {
  people: Person[];
  groups: Awaited<ReturnType<KudosStore["listGroups"]>>;
  segment: ResolvedSegment;
}

async function buildSheet(dataset: ExportDataset, ctx: ReportContext, request: ReportRequest, shared: Shared): Promise<Sheet[]> {
  switch (dataset) {
    case "people":
      return [await peopleSheet(ctx, shared)];
    case "kudos":
      return [await kudosSheet(ctx, request, shared)];
    case "ledger":
      return ctx.settings.pointsEnabled ? [await ledgerSheet(ctx, request, shared)] : [];
    case "redemptions":
      return ctx.settings.pointsEnabled ? [await redemptionsSheet(ctx, request, shared)] : [];
    case "awards":
      return [await awardsSheet(ctx, request, shared)];
    case "challenges":
      return [await challengesSheet(ctx, request, shared)];
    case "qr":
      return [await qrSheet(ctx, request, shared)];
    case "surveys":
      return [await surveysSheet(ctx, request, shared)];
  }
}

const sheet = (dataset: ExportDataset, columns: readonly string[], rows: Cell[][], dateColumns: string[] = []): Sheet => ({ dataset, name: DATASET_LABELS[dataset], columns: [...columns], rows, dateColumns });

/** People: who, groups, role, start date, and the birthday (month and day) only while their birthday post is on. */
async function peopleSheet(ctx: ReportContext, { people, groups, segment }: Shared): Promise<Sheet> {
  const [giving, dates, prefs] = await Promise.all([ctx.store.listPersonGiving(), ctx.store.listCelebrations(), ctx.store.listCelebrationPrefs()]);
  const roles = new Map(giving.map((g) => [g.personId, g]));
  const prefsById = prefsMap(prefs);
  const groupNames = new Map<string, string[]>();
  for (const g of [...groups].sort((a, b) => a.name.localeCompare(b.name))) for (const id of g.memberIds) groupNames.set(id, [...(groupNames.get(id) ?? []), g.name]);
  const columns = ["name", "email", "active", "guest", "groups", "role", "start_date", "birthday"];
  const rows: Cell[][] = people
    .filter((p) => !p.isBot && personInSegment(p.id, segment.members))
    .map((p) => {
      const birthday = dates.find((d) => d.personId === p.id && d.kind === "birthday");
      const start = dates.find((d) => d.personId === p.id && d.kind === "work_anniversary");
      const role = isOwner(ctx.owners, p.email) ? "owner" : countedRole(p, roles.get(p.id));
      return [
        p.realName ?? p.displayName,
        p.email,
        p.isActive ? "yes" : "no",
        p.isGuest ? "yes" : "no",
        (groupNames.get(p.id) ?? []).join("; "),
        role,
        start?.year ? formatStartDate(start) : null,
        // Month and day only (MM-DD), never a year; nothing when they turned their birthday post off.
        birthday && prefsOf(prefsById, p.id).birthdayPost ? formatBirthday(birthday) : null,
      ];
    });
  return sheet("people", columns, rows, ["start_date"]);
}

async function kudosSheet(ctx: ReportContext, request: ReportRequest, { people, segment }: Shared): Promise<Sheet> {
  const window = request.window;
  const [kudos, types, gives] = await Promise.all([
    ctx.store.listKudos(window ? { from: window.start, to: window.end } : {}),
    ctx.store.listKudosTypes({ includeInactive: true }),
    ctx.settings.pointsEnabled ? ctx.store.listLedger({ kinds: ["give"], ...(window ? { from: window.start, to: window.end } : {}) }) : Promise.resolve([]),
  ]);
  const points = new Map<string, number>();
  for (const g of gives) if (g.kudosId) points.set(g.kudosId, (points.get(g.kudosId) ?? 0) + g.amount);
  const row = kudosRowBuilder(people, types, ctx.timeZone);
  const mine = kudos.filter((k) => kudosInSegment(k, segment.members)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const columns = ctx.settings.pointsEnabled ? [...EXPORT_COLUMNS, "points"] : [...EXPORT_COLUMNS];
  return sheet("kudos", columns, mine.map((k) => (ctx.settings.pointsEnabled ? [...row(k), points.get(k.id) ?? 0] : row(k))), ["local_date"]);
}

async function ledgerSheet(ctx: ReportContext, request: ReportRequest, { people, segment }: Shared): Promise<Sheet> {
  const window = request.window;
  const entries = (await ctx.store.listLedger(window ? { from: window.start, to: window.end } : {}))
    .filter((e) => personInSegment(e.personId, segment.members) || (segment.members !== null && !!e.giverId && segment.members.has(e.giverId)))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const labels = await rewardLabels(ctx.store, entries);
  const row = ledgerRowBuilder(people, ctx.timeZone);
  return sheet("ledger", LEDGER_COLUMNS, entries.map((e) => row(e, labels)), ["local_date"]);
}

async function redemptionsSheet(ctx: ReportContext, request: ReportRequest, { people, segment }: Shared): Promise<Sheet> {
  const window = request.window;
  const redemptions = (await ctx.store.listRedemptions(window ? { from: window.start } : {}))
    .filter((r) => inWindow(r.requestedAt, window) && personInSegment(r.personId, segment.members))
    .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime() || a.id.localeCompare(b.id));
  const row = redemptionRowBuilder(people, ctx.settings.dollarsPerPoint, ctx.timeZone);
  const skip = REDEMPTION_COLUMNS.indexOf("tracking_url");
  return sheet("redemptions", REPORT_REDEMPTION_COLUMNS, redemptions.map((r) => row(r).filter((_, i) => i !== skip)), ["local_date"]);
}

async function awardsSheet(ctx: ReportContext, request: ReportRequest, { people, segment }: Shared): Promise<Sheet> {
  const window = request.window;
  const [grants, awards] = await Promise.all([ctx.store.listAwardGrants(window ? { from: window.start, to: window.end } : {}), ctx.store.listAwards({ includeArchived: true })]);
  const awardName = new Map(awards.map((a) => [a.id, a.name]));
  const { name, email } = names(people);
  const pointsOn = ctx.settings.pointsEnabled;
  const columns = ["given_at_utc", "local_date", "award", "recipient", "recipient_email", "giver", "giver_email", "message", ...(pointsOn ? ["points"] : [])];
  const rows: Cell[][] = grants
    .filter((g) => inWindow(g.createdAt, window) && (personInSegment(g.recipientId, segment.members) || (segment.members !== null && segment.members.has(g.giverId))))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map((g) => [iso(g.createdAt), localDate(g.createdAt, ctx.timeZone), awardName.get(g.awardId) ?? "", name(g.recipientId), email(g.recipientId), name(g.giverId), email(g.giverId), g.message, ...(pointsOn ? [g.points] : [])]);
  return sheet("awards", columns, rows, ["local_date"]);
}

/** Challenge claims: who, which, status (and points). Never the evidence (files or links) or the notes. */
async function challengesSheet(ctx: ReportContext, request: ReportRequest, { people, segment }: Shared): Promise<Sheet> {
  const window = request.window;
  const [claims, challenges] = await Promise.all([ctx.store.listChallengeClaims(), ctx.store.listChallenges()]);
  const title = new Map(challenges.map((c) => [c.id, c.title]));
  const { name, email } = names(people);
  const pointsOn = ctx.settings.pointsEnabled;
  const columns = ["submitted_at_utc", "local_date", "challenge", "person", "person_email", "status", ...(pointsOn ? ["points"] : []), "reviewed_at_utc", "reviewed_by"];
  const rows: Cell[][] = claims
    .filter((c) => inWindow(c.createdAt, window) && personInSegment(c.personId, segment.members))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map((c) => [
      iso(c.createdAt),
      localDate(c.createdAt, ctx.timeZone),
      title.get(c.challengeId) ?? "",
      name(c.personId),
      email(c.personId),
      c.status,
      ...(pointsOn ? [c.points] : []),
      iso(c.reviewedAt),
      c.reviewedByPersonId ? name(c.reviewedByPersonId) : c.reviewedBy,
    ]);
  return sheet("challenges", columns, rows, ["local_date"]);
}

/** QR recognitions: teammates' kudos from a QR code and approved visitor notes (name and organization; never the visitor's email or client hash). */
async function qrSheet(ctx: ReportContext, request: ReportRequest, { people, segment }: Shared): Promise<Sheet> {
  const window = request.window;
  const [kudos, notes] = await Promise.all([
    ctx.store.listKudos(window ? { from: window.start, to: window.end } : {}),
    // Visitor notes by when they were approved (shared), like Analytics' "Visitor notes shared".
    ctx.store.listQrRecognitions({ statuses: ["approved"], ...(window ? { moderatedAfter: window.start, moderatedBefore: window.end } : {}) }),
  ]);
  const { name, email } = names(people);
  // A teammate's QR kudos is shared when it's sent; a visitor's note when it's approved.
  const columns = ["shared_at_utc", "local_date", "from_type", "from", "organization", "recipients", "recipient_emails", "message"];
  type Row = { at: Date; id: string; cells: Cell[] };
  const out: Row[] = [];
  for (const k of kudos.filter((k: Kudos) => k.source === "qr" && kudosInSegment(k, segment.members))) {
    out.push({ at: k.createdAt, id: k.id, cells: [iso(k.createdAt), localDate(k.createdAt, ctx.timeZone), "teammate", name(k.giverId), null, k.recipientIds.map(name).join("; "), k.recipientIds.map(email).join("; "), k.message] });
  }
  for (const n of notes.filter((n) => n.mode === "external" && n.moderatedAt && inWindow(n.moderatedAt, window) && (segment.members === null || n.recipientIds.some((id) => segment.members!.has(id))))) {
    const at = n.moderatedAt!;
    out.push({ at, id: n.id, cells: [iso(at), localDate(at, ctx.timeZone), "visitor", n.submitterName, n.submitterOrg, n.recipientIds.map(name).join("; "), n.recipientIds.map(email).join("; "), n.message] });
  }
  out.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  return sheet("qr", columns, out.map((r) => r.cells), ["local_date"]);
}

/**
 * Surveys, with the anonymity rules: an anonymous round appears only as the totals
 * kudos_survey_results() gives once it's unlocked (closed AND enough responses, never below 3);
 * a locked round says "locked" and has no numbers; never a row-level answer or a per-person
 * completion for it (a completion count only), and never filtered by the segment. Attributed
 * rounds: whole-round totals, plus each person's answers filtered by the segment (an onboarding
 * check-in for someone outside the segment is left out).
 */
async function surveysSheet(ctx: ReportContext, request: ReportRequest, { people, segment }: Shared): Promise<Sheet> {
  const window = request.window;
  const [surveys, rounds] = await Promise.all([ctx.store.listSurveys(), ctx.store.listSurveyRounds()]);
  const byId = new Map(surveys.map((s) => [s.id, s]));
  const chosen = rounds
    // Every round open at some point in the range (opened before it and still open counts too).
    .filter((r) => byId.has(r.surveyId) && (window === null || (r.opensAt < window.end && (r.closedAt ?? r.closesAt) > window.start)))
    .filter((r) => !(r.personId && segment.members !== null && !segment.members.has(r.personId)))
    .sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime() || a.id.localeCompare(b.id));
  const completions = chosen.length ? await ctx.store.listSurveyCompletions({ roundIds: chosen.map((r) => r.id) }) : [];
  const completedBy = new Map<string, number>();
  for (const c of completions) completedBy.set(c.roundId, (completedBy.get(c.roundId) ?? 0) + 1);
  const { name, email } = names(people);
  const blank = (n: number) => Array.from({ length: n }, () => null);
  const rows: Cell[][] = [[SURVEY_NOTE, ...blank(6), "note", ...blank(SURVEY_COLUMNS.length - 8)]];
  for (const round of chosen) {
    const survey = byId.get(round.surveyId)!;
    const results = await ctx.store.surveyResults(round.id);
    const base = (state: string): Cell[] => [survey.title, survey.kind, survey.anonymity, roundLabel(survey, round, name), localDate(round.opensAt, ctx.timeZone), localDate(round.closedAt, ctx.timeZone), state];
    if (isLocked(survey, round, results)) {
      // Locked: the word "locked" and why, and no numbers at all.
      rows.push([...base(lockedText(results)), "round", ...blank(SURVEY_COLUMNS.length - 8)]);
      continue;
    }
    const open = results as Extract<SurveyResults, { locked: false }>;
    rows.push([...base("unlocked"), "round", null, null, null, null, null, open.responses, null, completedBy.get(round.id) ?? 0, null, null, null]);
    // AGGREGATE_COLUMNS: question_number, question, type, category, answer, count, answered.
    for (const a of aggregateRows(open)) rows.push([...base("unlocked"), "total", ...a.slice(0, 7).map((c) => c ?? null), null, null, null, null]);
    if (survey.anonymity === "attributed" && open.anonymity === "attributed") {
      const questions = [...open.questions].sort((x, y) => x.position - y.position);
      for (const p of (open.people ?? []).filter((x) => personInSegment(x.personId, segment.members))) {
        for (const q of questions) rows.push([...base("unlocked"), "answer", q.position + 1, q.prompt, q.type, q.category, valueText(p.answers[q.id]), null, null, null, name(p.personId), email(p.personId), iso(p.submittedAt)]);
      }
    }
  }
  return sheet("surveys", SURVEY_COLUMNS, rows, ["round_opened", "round_closed"]);
}

/** Locked by the database, or (belt and braces) an anonymous round that isn't closed with enough responses. */
function isLocked(survey: Survey, round: SurveyRound, results: SurveyResults): boolean {
  if (results.locked) return true;
  if (survey.anonymity !== "anonymous" && results.anonymity !== "anonymous") return false;
  return resultsLock({ anonymity: "anonymous", closed: round.closedAt !== null && results.closed, responses: results.responses, minResponses: results.minResponses }).locked;
}

function lockedText(results: SurveyResults): string {
  if (!results.locked) return "locked";
  return results.reason === "open" ? "locked (not closed yet)" : "locked (not enough responses yet)";
}

function roundLabel(survey: Survey, round: SurveyRound, name: (id: string | null) => string): string {
  if (survey.kind === "onboarding" && round.personId) return `Day ${survey.onboardingDay ?? ""} check-in: ${name(round.personId)}`;
  return round.roundKey === "once" ? "Only round" : round.roundKey;
}

