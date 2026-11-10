/** Reads a person's points from the store (the ledger) and summarizes them with the pure math. */
import type { KudosStore } from "@/lib/data/store";
import type { PointsConfig } from "@/lib/domain/types";
import { allowanceSummary, balanceOf, monthWindow, type AllowanceSummary, type Balance } from "./math";

export interface PointsSnapshot {
  config: PointsConfig;
  /** What they can still give this month. */
  allowance: AllowanceSummary;
  /** What they've earned and can spend. */
  balance: Balance;
}

/** Allowance left to give this month (only reads this month's gives by the person). */
export async function givingAllowance(
  store: KudosStore,
  personId: string,
  monthlyAllowance: number,
  now: Date,
  timeZone: string,
): Promise<AllowanceSummary> {
  const month = monthWindow(now, timeZone);
  const given = await store.listLedger({ giverId: personId, from: month.start, to: month.end });
  return allowanceSummary(given, personId, monthlyAllowance, now, timeZone);
}

export async function pointsSnapshot(store: KudosStore, personId: string, now: Date, timeZone: string): Promise<PointsSnapshot> {
  const config = await store.getPointsConfig();
  const [allowance, own] = await Promise.all([
    givingAllowance(store, personId, config.monthlyAllowance, now, timeZone),
    store.listLedger({ personId }),
  ]);
  return { config, allowance, balance: balanceOf(own, personId) };
}
