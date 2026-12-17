/**
 * The one points field (pure): what it lists for what was typed, how each amount is labelled, and
 * the live total line. Shared by the Slack form's options endpoint (/api/slack/options) and the
 * web PointsField.
 *
 * Money rules (Avi, locked): only a super admin (their counted role, read from the database) may
 * type any amount, and only they see dollars ("5,000 points ($500.00)", the total line with
 * dollars). Regular admins and everyone else who can give points pick presets only and see points
 * only: no "$", no rate, no "type an amount". Whatever is picked is checked again on submit
 * (prepareKudos() / checkGive()); this is a convenience, never the authority.
 */
import { centsForPoints, moneyText, rateRuleText } from "./amounts";
import { isPresetAmount, MAX_POINTS_PER_PERSON, pointsPhrase } from "./math";

/** Slack's most options in an external select's answer. */
export const MAX_POINTS_CHOICES = 100;

export interface PointsChoice {
  /** "+50 points", "+50 points ($5.00)" or "5,000 points ($500.00)". */
  label: string;
  /** The amount for each person ("0" = no points). */
  value: string;
}

export interface PointsChoicesInput {
  /** What was typed in the field ("" when it was just opened). */
  query: string;
  /** The company's preset amounts (settings.pointOptions; 0 = no points). */
  presets: readonly number[];
  /** Their allowance left (not used for a super admin). */
  remaining: number;
  /** A super admin (from the database role): any whole amount up to the limit. */
  unlimited: boolean;
  /** People picked in the form so far (0 or 1 = one person's share). */
  recipients: number;
  /** The point value (settings.dollarsPerPoint). */
  dollarsPerPoint: number;
  /** Dollars in the labels: a super admin with a point value set, never anyone else. */
  showDollars: boolean;
}

/** The amount typed: digits with commas, spaces or a leading + ignored; anything else is null. */
export function typedAmount(query: string): number | null {
  const text = query.trim().replace(/^\+/, "").replace(/[,\s]/g, "");
  if (!/^\d{1,12}$/.test(text)) return null;
  return Number(text);
}

/**
 * How an amount is labelled everywhere (the options and the form's initial_option, which must
 * match exactly): "No points"; a preset "+50 points" (a super admin's "+50 points ($5.00)");
 * another amount (super admins only) "5,000 points ($500.00)". Dollars only with `showDollars`
 * and a point value set. Always within Slack's 75 characters.
 */
export function pointsOptionLabel(amount: number, opts: { presets: readonly number[]; dollarsPerPoint: number; showDollars: boolean }): string {
  if (amount <= 0) return "No points";
  const cents = opts.showDollars ? centsForPoints(amount, opts.dollarsPerPoint) : null;
  const money = cents === null ? "" : ` (${moneyText(cents)})`;
  const number = amount.toLocaleString("en-US");
  return isPresetAmount(amount, opts.presets) ? `+${number} points${money}` : `${pointsPhrase(amount)}${money}`;
}

/** The cap option a super admin gets for a number past the limit. */
export function capLabel(opts: { dollarsPerPoint: number; showDollars: boolean }): string {
  const cents = opts.showDollars ? centsForPoints(MAX_POINTS_PER_PERSON, opts.dollarsPerPoint) : null;
  return `${pointsPhrase(MAX_POINTS_PER_PERSON)}${cents === null ? "" : ` (${moneyText(cents)})`}: the most for each person`;
}

/**
 * What the field lists. Opened with nothing typed: "No points" and the presets they can afford.
 * Digits typed: a super admin gets that amount first (or the limit, with the cap text), then the
 * presets starting with those digits; everyone else gets the matching presets only (all of them
 * when none match), never a typed amount. Not a number: the presets. A preset above their
 * allowance ÷ the people picked is left out (not for a super admin). At most 100.
 */
export function pointsChoices(input: PointsChoicesInput): PointsChoice[] {
  const labelOpts = { presets: input.presets, dollarsPerPoint: input.dollarsPerPoint, showDollars: input.showDollars && !!input.unlimited };
  const share = Math.floor(Math.max(0, input.remaining) / Math.max(1, input.recipients));
  const presets = [...new Set(input.presets.filter((n) => Number.isSafeInteger(n) && n > 0))]
    .sort((a, b) => a - b)
    .filter((n) => input.unlimited || n <= share);
  const choice = (n: number): PointsChoice => ({ label: pointsOptionLabel(n, labelOpts), value: String(n) });
  const all = (): PointsChoice[] => [choice(0), ...presets.map(choice)];

  const amount = typedAmount(input.query);
  if (input.query.trim() === "" || amount === null) return all().slice(0, MAX_POINTS_CHOICES);
  const digits = String(amount);
  const matching = presets.filter((n) => String(n).startsWith(digits));

  if (!input.unlimited) {
    const list = matching.length > 0 ? matching.map(choice) : all();
    return list.slice(0, MAX_POINTS_CHOICES);
  }
  if (amount === 0) return all().slice(0, MAX_POINTS_CHOICES);
  const first: PointsChoice =
    amount > MAX_POINTS_PER_PERSON ? { label: capLabel(labelOpts), value: String(MAX_POINTS_PER_PERSON) } : choice(amount);
  const rest = matching.filter((n) => String(n) !== first.value).map(choice);
  return [first, ...rest].slice(0, MAX_POINTS_CHOICES);
}

/**
 * The live total under the field, with two or more people and an amount (null otherwise). A super
 * admin: "3 people × 500 points = 1,500 points = $150.00 in gift cards (10 points = $1)." (points
 * only without a point value). Everyone else, points only: "3 people × 50 points = 150 points.
 * You'll have 250 left." (or that it's more than they have left).
 */
export function pointsTotalText(input: { perPerson: number; people: number; unlimited: boolean; remaining: number; dollarsPerPoint: number }): string | null {
  const people = Math.max(0, input.people);
  if (people < 2 || !(input.perPerson > 0)) return null;
  const total = input.perPerson * people;
  const sum = `${people} people × ${pointsPhrase(input.perPerson)} = ${pointsPhrase(total)}`;
  if (input.unlimited) {
    const cents = centsForPoints(total, input.dollarsPerPoint);
    const rate = rateRuleText(input.dollarsPerPoint);
    return cents === null || rate === null ? `${sum}.` : `${sum} = ${moneyText(cents)} in gift cards (${rate}).`;
  }
  const left = input.remaining - total;
  return left >= 0 ? `${sum}. You'll have ${left.toLocaleString("en-US")} left.` : `${sum}, more than the ${pointsPhrase(Math.max(0, input.remaining))} you have left.`;
}

/**
 * The web PointsField's caption. A super admin with a point value set: "50 points = $5.00 (10
 * points = $1)." for one person, the total line with dollars for several. Everyone else, points
 * only: "3 people × 50 points = 150 points" (nothing to add for one person). No amount, or taking
 * points away: points only, or nothing.
 */
export function pointsFieldCaption(input: { amount: number | null; people: number; showDollars: boolean; dollarsPerPoint: number }): string | null {
  const { amount, people } = input;
  if (amount === null || amount === 0 || !Number.isSafeInteger(amount)) return null;
  const cents = input.showDollars && amount > 0 ? centsForPoints(amount * Math.max(1, people), input.dollarsPerPoint) : null;
  const rate = rateRuleText(input.dollarsPerPoint);
  if (people >= 2) {
    const sum = `${people} people × ${pointsPhrase(Math.abs(amount))} = ${pointsPhrase(Math.abs(amount) * people)}`;
    return cents !== null && rate ? `${sum} = ${moneyText(cents)} (${rate}).` : sum;
  }
  return cents !== null && rate ? `${pointsPhrase(amount)} = ${moneyText(cents)} (${rate}).` : null;
}
