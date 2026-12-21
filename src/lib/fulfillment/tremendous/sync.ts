/**
 * "Sync all gift cards" (Admin > Rewards, super admins) and the daily cron: every US-dollar
 * Tremendous gift card for the US becomes a published gift card in Rewards, and stays current.
 * The rules are in sync-plan.ts; this loads the catalogue fresh, refuses to write anything when
 * it can't (Tremendous off, not set up, an error, an empty answer), then applies the plan with the
 * service-role store. New cards go through save_prize() like the prize form; updates, hiding and
 * showing again go through kudos_sync_gift_card() (one locked step per card, only on an unarchived
 * gift card that still sells the planned product).
 *
 * Safe to run twice in a row (or two at once): a second run finds nothing to change, and a new
 * card's id comes from its product, so the same card can't be added twice.
 */
import "server-only";
import type { KudosStore } from "@/lib/data/store";
import type { Env } from "../provider";
import { loadCatalog } from "./catalog";
import { isGiftCardProduct } from "./catalog-items";
import type { FetchLike } from "./client";
import { planCatalogSync, type CatalogSyncPlan } from "./sync-plan";

export interface CatalogSyncCounts {
  added: number;
  updated: number;
  hidden: number;
  /** Hidden cards whose product came back. */
  shownAgain: number;
  unchanged: number;
  /** Gift cards Tremendous lists that we don't offer (outside the US, no amounts, a blocked group). */
  skipped: number;
  /** Of those, how many are left out because their group is blocked (missing = none). */
  blocked?: number;
  failed: number;
  /** Not started because the run reached its time budget (the next run carries on). */
  left: number;
}

export type CatalogSyncResult =
  | { ok: true; counts: CatalogSyncCounts; message: string; errors: string[] }
  /** Nothing was written; `message` says why (safe to show an admin: no key, no stack trace). */
  | { ok: false; state: "off" | "unconfigured" | "error" | "empty"; message: string };


export const SYNC_OFF_MESSAGE =
  "Tremendous is turned off (KUDOS_TREMENDOUS_ENABLED isn't 1), so gift cards weren't synced and nothing was changed.";
export const SYNC_EMPTY_MESSAGE = "Tremendous returned no US gift cards, so nothing was changed. Try again later.";
/** More than this share of our cards gone at once looks like another account or base URL, not real changes. */
export const MASS_HIDE_SHARE = 0.5;
/** …once at least this many would be hidden (a handful going away is normal). */
export const MASS_HIDE_MIN = 5;

export function massHideMessage(hide: number, matched: number): string {
  return `Nothing was changed: Tremendous no longer lists ${hide.toLocaleString("en-US")} of your ${matched.toLocaleString("en-US")} gift cards, which looks like a different Tremendous account or address (KUDOS_TREMENDOUS_BASE_URL), not real changes. Check the Tremendous settings. To retire those cards on purpose, archive them first.`;
}

export const SYNC_NEEDS_RATE_NOTE = "Set the point value in Settings (10 points = $1) to add them: none can be priced without it.";

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "Gift cards synced: 12 added, 3 updated, 1 hidden, 140 unchanged." (+ shown again, skipped, failed when any). */
export function syncMessage(counts: CatalogSyncCounts, notes: readonly string[] = []): string {
  const parts = [`${counts.added.toLocaleString("en-US")} added`, `${counts.updated.toLocaleString("en-US")} updated`, `${counts.hidden.toLocaleString("en-US")} hidden`];
  if (counts.shownAgain > 0) parts.push(`${counts.shownAgain.toLocaleString("en-US")} shown again`);
  parts.push(`${counts.unchanged.toLocaleString("en-US")} unchanged`);
  const extra: string[] = [];
  const blocked = counts.blocked ?? 0;
  if (blocked > 0) extra.push(`${plural(blocked, "new card")} left out: ${blocked === 1 ? "its group is" : "their group is"} blocked.`);
  if (counts.skipped > blocked) extra.push(`${plural(counts.skipped - blocked, "card")} Tremendous lists couldn't be offered (outside the US or no amounts).`);
  if (counts.failed > 0) extra.push(`${plural(counts.failed, "change")} couldn't be saved; run the sync again.`);
  if (counts.left > 0) extra.push(`${plural(counts.left, "card")} still to do: run the sync again to finish (the daily run also carries on).`);
  return [`Gift cards synced: ${parts.join(", ")}.`, ...extra, ...notes].join(" ");
}

/** A catalogue error for the sync: nothing was changed, and "try again" rather than the picker's button. */
function syncWording(message: string): string {
  return `Nothing was changed. ${message.replace(/try “Refresh catalog”/gi, "try again").replace(/“Refresh catalog”/g, "the sync")}`;
}

/** Loads the catalogue now (not the cached copy) and works out the plan, without writing anything. */
export async function planTremendousSync(
  env: Env,
  store: KudosStore,
  options: Pick<SyncOptions, "fetchImpl"> = {},
): Promise<{ ok: true; plan: CatalogSyncPlan } | Extract<CatalogSyncResult, { ok: false }>> {
  const catalog = await loadCatalog(env, { refresh: true, fetchImpl: options.fetchImpl });
  if (catalog.state === "off") return { ok: false, state: "off", message: SYNC_OFF_MESSAGE };
  if (catalog.state !== "ok") return { ok: false, state: catalog.state, message: syncWording(catalog.message) };
  // The refresh failed and this is the last catalogue that loaded: never hide or add from it.
  if (catalog.warning) return { ok: false, state: "error", message: syncWording(catalog.warning) };
  // No gift cards at all would hide every card: treat it as a problem, not as "everything is gone".
  if (!catalog.products.some(isGiftCardProduct)) return { ok: false, state: "empty", message: SYNC_EMPTY_MESSAGE };
  const [prizes, config, settings] = await Promise.all([store.listPrizes({ includeHidden: true }), store.getPointsConfig(), store.getSettings()]);
  const plan = planCatalogSync(catalog.products, prizes, config.dollarsPerPoint, settings.blockedGiftCardGroups);
  // Most of our cards gone at once (e.g. the sandbox and production have different product ids):
  // hiding them all and adding a second copy of each would be wrong, so nothing is written.
  // Counted on cards this run would hide because their product isn't listed (not cards hidden for
  // their range), out of the cards that aren't already hidden for a missing product: products that
  // go one at a time over weeks never add up to a refusal, a switch of account or address does.
  const base = plan.matched - plan.stillMissing;
  if (plan.newlyMissing >= MASS_HIDE_MIN && plan.newlyMissing > base * MASS_HIDE_SHARE) {
    return { ok: false, state: "error", message: massHideMessage(plan.newlyMissing, base) };
  }
  return { ok: true, plan };
}

/** How many cards are saved at once (each is its own small transaction). */
export const SYNC_CONCURRENCY = 6;
/** Stop starting new saves after this long, so a run ends well inside Vercel's 60 s limit. */
export const SYNC_BUDGET_MS = 45_000;

export interface SyncOptions {
  fetchImpl?: FetchLike;
  concurrency?: number;
  budgetMs?: number;
  now?: () => number;
}

/** Runs `task` over `items`, `limit` at a time, starting none after `stop()` says so. */
async function pool<T>(items: readonly T[], limit: number, stop: () => boolean, task: (item: T) => Promise<void>): Promise<number> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stop()) await task(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return items.length - next;
}

/** The whole sync. `store` must be the service-role store (call it after the cron secret or assertSuperAdmin()). */
export async function syncTremendousCatalog(env: Env, store: KudosStore, options: SyncOptions = {}): Promise<CatalogSyncResult> {
  const now = options.now ?? Date.now;
  const started = now();
  const planned = await planTremendousSync(env, store, options);
  if (!planned.ok) return planned;
  const { plan } = planned;
  const counts: CatalogSyncCounts = { added: 0, updated: 0, hidden: 0, shownAgain: 0, unchanged: plan.unchanged, skipped: plan.skipped.filter((s) => s.reason !== "needs_rate").length, failed: 0, left: 0 };
  const blocked = plan.skipped.filter((s) => s.reason === "blocked_group").length;
  if (blocked > 0) counts.blocked = blocked;
  const errors: string[] = [];
  const failed = (what: string, error: unknown) => {
    counts.failed += 1;
    // Product ids only: never a key, a link or a response body.
    errors.push(`${what}: ${error instanceof Error ? error.message.slice(0, 200) : "unexpected error"}`);
  };
  const outOfTime = () => now() - started >= (options.budgetMs ?? SYNC_BUDGET_MS);
  const limit = options.concurrency ?? SYNC_CONCURRENCY;

  // Hiding first (keeps the shop honest), then showing again and updates; each card in its own
  // locked step, only while it still sells the product it was planned for.
  counts.left += await pool(plan.hide, limit, outOfTime, async (hide) => {
    try {
      if (await store.updateCatalogGiftCard(hide.prizeId, hide.patch)) counts.hidden += 1;
      else counts.unchanged += 1;
    } catch (error) {
      failed(`hide ${hide.productId}`, error);
    }
  });
  counts.left += await pool([...plan.unhide, ...plan.update], limit, outOfTime, async (update) => {
    try {
      if (await store.updateCatalogGiftCard(update.prizeId, update.patch)) {
        if (update.patch.showAgain) counts.shownAgain += 1;
        if (Object.keys(update.patch).some((k) => k !== "showAgain" && k !== "expect")) counts.updated += 1;
      } else {
        counts.unchanged += 1;
      }
    } catch (error) {
      failed(`update ${update.productId}`, error);
    }
  });
  counts.left += await pool(plan.add, limit, outOfTime, async (add) => {
    try {
      await store.savePrize(null, add.input, { newId: add.prizeId, images: add.images });
      counts.added += 1;
    } catch (error) {
      // Another sync added it a moment ago (its id comes from the product): nothing to do.
      if (await store.getPrize(add.prizeId).catch(() => null)) counts.unchanged += 1;
      else failed(`add ${add.productId}`, error);
      return;
    }
    try {
      await store.updateCatalogGiftCard(add.prizeId, {
        giftCardGroup: add.giftCardGroup,
        expect: { productId: add.productId, amountMode: add.input.amountMode ?? "fixed" },
      });
    } catch (error) {
      // The card is in the shop; only its subcategory is missing until the next run.
      failed(`subcategory for ${add.productId}`, error);
    }
  });
  const waiting = plan.skipped.filter((s) => s.reason === "needs_rate").length;
  const notes = waiting > 0 ? [`${plural(waiting, "card")} ${waiting === 1 ? "waits" : "wait"} for a point value. ${SYNC_NEEDS_RATE_NOTE}`] : [];
  return { ok: true, counts, message: syncMessage(counts, notes), errors };
}
