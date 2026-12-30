/**
 * Any-amount gift cards and redeem-time questions: pure rules shared by the web checkout, the
 * Slack redeem modal and MemoryStore. The database (kudos_request_redemption()) checks the same
 * things again and is the source of truth; nothing here is trusted from the browser.
 *
 * Points for an amount: ceil(amount / settings.dollarsPerPoint), in whole points, rounded up, so
 * a $20 card at 10 points = $1 is 200 points and $20.05 is 201. The sum is done in integers (cents
 * and ten-thousandths of a dollar, the rate's precision), so 20 / 0.1 never becomes 200.0000001.
 */
import type { Prize, PrizeQuestion, RedemptionAnswer } from "@/lib/domain/types";

/** The database's cap on a gift-card amount: $1,000,000. */
export const MAX_AMOUNT_CENTS = 100_000_000;
export const MAX_QUESTIONS = 3;
export const MAX_CHOICES = 20;
export const MAX_ANSWER_LENGTH = 200;
export const MAX_QUESTION_LABEL = 60;
export const MAX_CHOICE_LENGTH = 40;

export const AMOUNT_FORMAT_MESSAGE = "Enter an amount in dollars and cents, like 25 or 12.50";
export const AMOUNT_NEEDS_RATE_MESSAGE = "Gift card amounts need a point value. Ask an admin to set it in Settings";

/** "$5.00" (the database's wording for a range). */
export function rangeDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** "$20" or "$20.05". */
export function amountLabel(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

export function isAnyAmount(prize: Pick<Prize, "type" | "amountMode">): boolean {
  return prize.type === "gift_card" && prize.amountMode === "any";
}

/** An any-amount gift card's range, or null. */
export function amountRange(prize: Pick<Prize, "type" | "amountMode" | "amountMinCents" | "amountMaxCents">): { minCents: number; maxCents: number } | null {
  if (!isAnyAmount(prize) || !prize.amountMinCents || !prize.amountMaxCents) return null;
  return { minCents: prize.amountMinCents, maxCents: prize.amountMaxCents };
}

/** A typed amount ("20", "$12.50", "12.5") → cents; null for anything else (3 decimals, letters, 0, negative). */
export function parseAmount(text: string): number | null {
  const m = /^\$?\s*(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

/** The rate in ten-thousandths of a dollar (its stored precision), or null when it isn't set. */
function rateUnits(dollarsPerPoint: number): number | null {
  if (!Number.isFinite(dollarsPerPoint) || dollarsPerPoint <= 0) return null;
  const units = Math.round(dollarsPerPoint * 10_000);
  return units > 0 ? units : null;
}

/** Whole points an amount costs (rounded up), or null when there's no point value. */
export function pointsForAmount(cents: number, dollarsPerPoint: number): number | null {
  const rate = rateUnits(dollarsPerPoint);
  if (rate === null || !Number.isInteger(cents) || cents <= 0) return null;
  // cents / 100 dollars ÷ (rate / 10,000 dollars per point) = cents × 100 / rate points.
  return Math.ceil((cents * 100) / rate);
}

/**
 * What `points` are worth in gift cards, in whole cents, rounded down (as maxClaim() does:
 * floor(points × rate / 100)), or null when there's no point value. 50 points at $0.10 = 500.
 */
export function centsForPoints(points: number, dollarsPerPoint: number): number | null {
  const rate = rateUnits(dollarsPerPoint);
  if (rate === null || !Number.isFinite(points)) return null;
  return Math.floor((Math.max(0, Math.floor(points)) * rate) / 100);
}

/** The point value with its own precision (at least 2 decimals, up to 4): "$0.10", "$0.025". */
export function rateText(dollarsPerPoint: number): string {
  return `$${dollarsPerPoint.toFixed(4).replace(/0{1,2}$/, "")}`;
}

/**
 * The point value as people read it: "10 points = $1" (from settings.dollarsPerPoint: $0.05 is
 * "20 points = $1", $1 is "1 point = $1"). A rate that doesn't make a whole number of points per
 * dollar keeps the per-point form: "1 point = $0.0333", "1 point = $2.00". Worked out in the
 * rate's own units (ten-thousandths of a dollar), so 1 / 0.1 never drifts. Null: no point value.
 */
export function rateRuleText(dollarsPerPoint: number): string | null {
  const rate = rateUnits(dollarsPerPoint);
  if (rate === null) return null;
  if (10_000 % rate === 0) {
    const perDollar = 10_000 / rate;
    return `${perDollar.toLocaleString("en-US")} ${perDollar === 1 ? "point" : "points"} = $1`;
  }
  return `1 point = ${rateText(dollarsPerPoint)}`;
}

/** "$5.00", "$1,500.00": dollars and cents with thousands separators. */
export function moneyText(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The most they can claim on an any-amount card with `available` points: the card's max, or the
 * largest amount whose price (pointsForAmount(), rounded up) fits the balance, whichever is lower.
 * In integers: ceil(cents × 100 / rate) ≤ points ⇔ cents ≤ floor(points × rate / 100). So 275
 * points at $0.10 is $27.50. `short` = the balance doesn't reach the card's minimum (and by how many
 * points); `null` = no point value is set, so nothing can be priced.
 */
export type MaxClaim = { ok: true; maxCents: number } | { ok: false; pointsNeeded: number };

export function maxClaim(range: { minCents: number; maxCents: number }, available: number, dollarsPerPoint: number): MaxClaim | null {
  const rate = rateUnits(dollarsPerPoint);
  const minPoints = pointsForAmount(range.minCents, dollarsPerPoint);
  if (rate === null || minPoints === null) return null;
  const points = Math.max(0, Math.floor(available));
  const byBalance = centsForPoints(points, dollarsPerPoint)!;
  const maxCents = Math.min(range.maxCents, byBalance);
  if (maxCents < range.minCents) return { ok: false, pointsNeeded: Math.max(1, minPoints - points) };
  return { ok: true, maxCents };
}

/** "You can claim up to $27.50 (card range $5–$500)." */
export function maxClaimHint(range: { minCents: number; maxCents: number }, claim: { maxCents: number }): string {
  return `You can claim up to ${amountLabel(claim.maxCents)} (card range ${amountLabel(range.minCents)}–${amountLabel(range.maxCents)}).`;
}

/** "You need 25 more points for this card." */
export function shortOfMinText(pointsNeeded: number): string {
  return `You need ${pointsNeeded.toLocaleString("en-US")} more ${pointsNeeded === 1 ? "point" : "points"} for this card.`;
}

/** An amount over what they can claim: "You can claim up to $27.50." */
export function overMaxText(claim: { maxCents: number }): string {
  return `You can claim up to ${amountLabel(claim.maxCents)}.`;
}

/** "27.50" or "100": a max to prefill an amount box with (no "$", which parseAmount() reads anyway). */
export function amountInputValue(cents: number): string {
  return amountLabel(cents).slice(1);
}

/**
 * The balance check for a typed amount (after amountProblem() passed): over the max names the max,
 * below the card's minimum says how many more points; null = they can afford it.
 */
export function amountOverBalance(range: { minCents: number; maxCents: number }, cents: number, available: number, dollarsPerPoint: number): string | null {
  const claim = maxClaim(range, available, dollarsPerPoint);
  if (claim === null) return null;
  if (!claim.ok) return shortOfMinText(claim.pointsNeeded);
  return cents > claim.maxCents ? overMaxText(claim) : null;
}

/** Why this amount can't be redeemed (the database's wording), or null. */
export function amountProblem(prize: Pick<Prize, "type" | "amountMode" | "amountMinCents" | "amountMaxCents">, cents: number | null, dollarsPerPoint: number): string | null {
  const range = amountRange(prize);
  if (!range) return "Pick one of the gift card amounts";
  if (cents === null) return AMOUNT_FORMAT_MESSAGE;
  if (cents < range.minCents || cents > range.maxCents) return `Enter an amount from ${rangeDollars(range.minCents)} to ${rangeDollars(range.maxCents)}`;
  if (pointsForAmount(cents, dollarsPerPoint) === null) return AMOUNT_NEEDS_RATE_MESSAGE;
  return null;
}

/** "Between $5 and $100. 10 points = $1." */
export function amountHint(range: { minCents: number; maxCents: number }, dollarsPerPoint: number): string {
  const rule = rateRuleText(dollarsPerPoint);
  const rate = rule ? ` ${rule}.` : "";
  return `Between ${amountLabel(range.minCents)} and ${amountLabel(range.maxCents)}.${rate}`;
}

// ---------------------------------------------------------------------------
// Redeem-time questions
// ---------------------------------------------------------------------------

export function questionsOf(prize: Pick<Prize, "questions">): PrizeQuestion[] {
  return prize.questions ?? [];
}

/** Whether it can't be bought without an answer (a size): a direct gift, which asks nothing, can't be one of these. */
export function needsAnswer(prize: Pick<Prize, "questions">): boolean {
  return questionsOf(prize).some((q) => q.required);
}

/**
 * Checks answers against the prize's questions, as kudos_request_redemption() does: a required
 * one needs an answer, a choice must be one of the choices, free text is up to 200 characters,
 * and answers to questions it doesn't ask are refused. Returns them trimmed, in the prize's order
 * (empty optional ones left out), or null when there are none.
 */
export function checkAnswers(
  questions: readonly PrizeQuestion[],
  answers: readonly RedemptionAnswer[] | null | undefined,
): { ok: true; answers: RedemptionAnswer[] | null } | { ok: false; message: string; label: string | null } {
  const given = answers ?? [];
  if (given.some((a) => !questions.some((q) => q.label === a.label))) {
    return { ok: false, message: "Those answers don't match this prize's questions. Reload it and try again", label: null };
  }
  const out: RedemptionAnswer[] = [];
  for (const q of questions) {
    const value = (given.find((a) => a.label === q.label)?.value ?? "").trim();
    if (!value) {
      if (q.required) return { ok: false, message: `Answer “${q.label}”`, label: q.label };
      continue;
    }
    if (value.length > MAX_ANSWER_LENGTH) return { ok: false, message: `Keep “${q.label}” under ${MAX_ANSWER_LENGTH} characters`, label: q.label };
    if (q.choices.length > 0 && !q.choices.includes(value)) return { ok: false, message: `Pick one of the choices for “${q.label}”`, label: q.label };
    out.push({ label: q.label, value });
  }
  return { ok: true, answers: out.length > 0 ? out : null };
}

/** "Size: M · Colour: Navy" */
export function answersText(answers: readonly RedemptionAnswer[] | null | undefined): string | null {
  if (!answers || answers.length === 0) return null;
  return answers.map((a) => `${a.label}: ${a.value}`).join(" · ");
}

/**
 * The admin form's questions: up to 3 rows of question.N.{label,choices,required}; choices are
 * comma separated (empty = free text). The first problem, or the questions.
 */
export function parseQuestions(read: (name: string) => string): { ok: true; questions: PrizeQuestion[] } | { ok: false; message: string } {
  const questions: PrizeQuestion[] = [];
  for (let i = 0; i < MAX_QUESTIONS; i++) {
    const label = read(`question.${i}.label`).trim();
    const choicesText = read(`question.${i}.choices`).trim();
    if (!label && !choicesText) continue;
    if (!label || label.length > MAX_QUESTION_LABEL) return { ok: false, message: `Question ${i + 1}: give it a short label (up to ${MAX_QUESTION_LABEL} characters), like Size.` };
    if (questions.some((q) => q.label.toLowerCase() === label.toLowerCase())) return { ok: false, message: `“${label}” is asked twice.` };
    const choices = [...new Set(choicesText.split(",").map((c) => c.trim()).filter(Boolean))];
    if (choices.length > MAX_CHOICES) return { ok: false, message: `Question ${i + 1}: use at most ${MAX_CHOICES} choices.` };
    if (choices.some((c) => c.length > MAX_CHOICE_LENGTH)) return { ok: false, message: `Question ${i + 1}: keep each choice under ${MAX_CHOICE_LENGTH} characters.` };
    questions.push({ label, choices, required: read(`question.${i}.required`) === "on" });
  }
  return { ok: true, questions };
}
