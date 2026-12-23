/** Reads a person's points from the store (the ledger) and summarizes them with the pure math. */
import type { KudosStore } from "@/lib/data/store";
import type { PointsConfig } from "@/lib/domain/types";
import { allowanceWindow, countedGiving, effectiveGiving, type EffectiveGiving, type GivingDefaults } from "./giving";
import { allowanceSummary, balanceOf, lifetimeReceived, unlimitedSummary, type AllowanceSummary, type Balance } from "./math";

export interface PointsSnapshot {
  config: PointsConfig;
  /** Their effective giving setting (their own values, or the company defaults). */
  giving: EffectiveGiving;
  /** What they can still give in the current window (`unlimited` for a super admin); null when giving is off for them. */
  allowance: AllowanceSummary | null;
  /** What they've earned and can spend. */
  balance: Balance;
  /** Points received all time (kudos + admin additions; spending doesn't lower it). */
  received: number;
}

/**
 * A person's effective giving setting: their own values over the company defaults, and the
 * company giving mode. An admin or super admin role counts only while they're an active teammate
 * (countedGiving()); their person row is read only when they have one of those roles.
 */
export async function givingFor(store: KudosStore, personId: string, defaults?: GivingDefaults): Promise<EffectiveGiving> {
  const [config, own] = await Promise.all([defaults ? Promise.resolve(defaults) : store.getPointsConfig(), store.getPersonGiving(personId)]);
  return effectiveGiving(config, own?.role && own.role !== "member" ? countedGiving(await store.getPerson(personId), own) : own);
}

/**
 * Allowance left to give in the current window (only reads that window's gives by the person).
 * A super admin's is unlimited (nothing to read).
 */
export async function givingAllowance(
  store: KudosStore,
  personId: string,
  giving: EffectiveGiving,
  now: Date,
  timeZone: string,
): Promise<AllowanceSummary> {
  if (giving.unlimited) return unlimitedSummary(giving.period);
  const window = allowanceWindow(now, timeZone, giving.period, giving.resetAt);
  const given = await store.listLedger({ giverId: personId, from: window.start ?? undefined, to: window.end ?? undefined });
  return allowanceSummary(given, personId, giving, now, timeZone);
}

/**
 * The one path for "what can they give and spend": the home cards, `/kudos-balance` and (via
 * givingFor) the Slack form's picker and help. `defaults`: the company giving defaults when
 * the caller already has them (Slack reads the settings row with the service role); otherwise
 * they come from points_config(), which members may call. `known`: that config when the page has
 * read it already.
 */
export async function pointsSnapshot(
  store: KudosStore,
  personId: string,
  now: Date,
  timeZone: string,
  defaults?: GivingDefaults,
  known?: PointsConfig,
): Promise<PointsSnapshot> {
  const config = known ?? (await store.getPointsConfig());
  const [giving, own] = await Promise.all([givingFor(store, personId, defaults ?? config), store.listLedger({ personId })]);
  const allowance = giving.canGive ? await givingAllowance(store, personId, giving, now, timeZone) : null;
  return { config, giving, allowance, balance: balanceOf(own, personId), received: lifetimeReceived(own, personId) };
}
