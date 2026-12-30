/**
 * The daily price and shipping check (/api/cron/price-check): looks at the buy link of every premium
 * gift that's published and not archived (one hidden for stock too, so it can come back), and records
 * what it saw as the bot (store.recordBotPriceCheck()). The database decides what follows, by the same
 * rules as an admin's check: a price that would move the points or passes the threshold opens a price
 * review, sold out hides the gift, and shipping that changed is flagged. Nothing here changes points
 * or the regular cost: an admin does, by accepting the review.
 *
 * A page it can't read (blocked, a robot check, no price) is marked "needs a manual check" and the run
 * goes on; one gift never stops the others. Gifts it hasn't seen for longest go first, a few at a
 * time, and it starts none after its time budget, so what's left is first the next day.
 *
 * Gifts bought on Amazon are left out before anything is requested or recorded: their price, points and
 * stock stay as they are, the shelf says "Update price manually", and an admin records prices by hand.
 * The backup link is never read either.
 */
import { PointsRuleError, type BotPriceCheckInput, type KudosStore } from "@/lib/data/store";
import type { PrizeSourcing } from "@/lib/domain/types";
import { centsText } from "@/lib/points/premium";
import { soldOnAmazon } from "./amazon";
import type { PageResult } from "./fetch-page";
import { readProductPage } from "./price-page";

export const PRICE_CHECK_CONCURRENCY = 5;
/** No page is started after this; with one page's time limit it ends well inside the route's 60 s. */
export const PRICE_CHECK_BUDGET_MS = 40_000;
/** A gift looked at this recently is left alone (the cron ran twice, or by hand). */
export const PRICE_CHECK_EVERY_MS = 20 * 3_600_000;

export interface PriceCheckRunResult {
  status: "checked" | "nothing-due";
  /** Pages it read. */
  read: number;
  /** Pages an admin has to look at. */
  manual: number;
  /** New price reviews waiting for an admin. */
  reviews: number;
  shippingChanged: number;
  /** Not started because the run reached its time budget. */
  left: number;
  /** Gift ids and error words only. */
  errors: string[];
}

/** "Free shipping." / "Shipping $5.99." / "No shipping cost on the page." (kept with the check). */
export function shippingNote(cents: number | null): string {
  if (cents === null) return "No shipping cost on the page.";
  return cents === 0 ? "Free shipping." : `Shipping ${centsText(cents)}.`;
}

/** A gift an admin has to look at: `note` says why. */
function manualCheck(sourcing: Pick<PrizeSourcing, "prizeId"> & { buyUrl: string }, note: string): BotPriceCheckInput {
  return {
    prizeId: sourcing.prizeId,
    result: "manual",
    observedCents: null,
    regularCents: null,
    stockStatus: "unknown",
    onSale: false,
    shippingCents: null,
    source: sourcing.buyUrl,
    note,
  };
}

/** What to record for one gift from the page it got (pure). */
export function botCheckOf(sourcing: Pick<PrizeSourcing, "prizeId" | "stockStatus"> & { buyUrl: string }, page: PageResult): BotPriceCheckInput {
  const manual = (note: string) => manualCheck(sourcing, note);
  if (!page.ok) return manual(page.reason);
  const reading = readProductPage(page.html, page.url);
  if (!reading.ok) return manual(reading.reason);
  const { priceCents, listCents, stock, shippingCents } = reading.facts;
  // An admin's "discontinued" is theirs to undo (the database keeps it whatever the page says).
  if (sourcing.stockStatus === "discontinued" && stock === "in_stock") return manual("The store lists it in stock again, but an admin marked it discontinued. Record a price check to bring it back.");
  return {
    prizeId: sourcing.prizeId,
    result: "ok",
    observedCents: priceCents,
    regularCents: listCents,
    stockStatus: stock,
    onSale: listCents !== null,
    shippingCents,
    source: sourcing.buyUrl,
    note: shippingNote(shippingCents),
  };
}

export async function runPriceCheck(
  deps: { store: KudosStore; fetchPage: (url: string) => Promise<PageResult> },
  options: { now: Date; clock?: () => number; budgetMs?: number; concurrency?: number },
): Promise<PriceCheckRunResult> {
  const result: PriceCheckRunResult = { status: "checked", read: 0, manual: 0, reviews: 0, shippingChanged: 0, left: 0, errors: [] };
  const clock = options.clock ?? Date.now;
  const started = clock();
  const [prizes, sourcing] = await Promise.all([deps.store.listPrizes({ includeHidden: true }), deps.store.listPrizeSourcing()]);
  const gifts = new Set(prizes.filter((p) => p.type === "premium_gift" && p.isPublished && !p.isArchived).map((p) => p.id));
  const seen = (s: PrizeSourcing) => s.botCheckedAt?.getTime() ?? 0;
  const due = sourcing
    .filter((s): s is PrizeSourcing & { buyUrl: string } => Boolean(s.buyUrl) && !soldOnAmazon(s) && gifts.has(s.prizeId) && seen(s) <= options.now.getTime() - PRICE_CHECK_EVERY_MS)
    .sort((a, b) => seen(a) - seen(b));
  if (due.length === 0) return { ...result, status: "nothing-due" };

  let next = 0;
  const worker = async () => {
    while (next < due.length && clock() - started < (options.budgetMs ?? PRICE_CHECK_BUDGET_MS)) {
      const gift = due[next++]!;
      let check: BotPriceCheckInput;
      try {
        check = botCheckOf(gift, await deps.fetchPage(gift.buyUrl));
      } catch {
        // A page that breaks the reader is recorded like any other it can't read, so it isn't first in line every day.
        check = manualCheck(gift, "The check couldn't read the page.");
      }
      try {
        const done = await deps.store.recordBotPriceCheck(check).catch((error: unknown) => {
          // A price the rules refuse (e.g. more points than a gift can cost): an admin looks at it.
          if (check.result !== "ok" || !(error instanceof PointsRuleError)) throw error;
          check = manualCheck(gift, `${error.message}.`);
          return deps.store.recordBotPriceCheck(check);
        });
        if (check.result === "ok") result.read += 1;
        else result.manual += 1;
        if (done.review) result.reviews += 1;
        if (done.shippingChanged) result.shippingChanged += 1;
      } catch (error) {
        // This gift only (it couldn't be saved); the rest go on and it's first in line tomorrow.
        result.errors.push(`${gift.prizeId}: ${error instanceof Error ? error.message.slice(0, 200) : typeof error}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? PRICE_CHECK_CONCURRENCY, due.length) }, worker));
  result.left = due.length - next;
  return result;
}
