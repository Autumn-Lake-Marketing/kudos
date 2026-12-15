import "server-only";
import { getUserStore } from "@/lib/data";
import { needsAction, OPEN_STATUSES } from "@/lib/redemptions/queue";

/**
 * How many requests need action (the Requests badge), read through the signed-in person's own
 * store, so row level security decides what they can count. Only called for someone who handles
 * requests. A failed read is no badge (null), never a broken page.
 */
export async function requestsNeedingActionCount(): Promise<number | null> {
  try {
    const store = await getUserStore();
    return needsAction(await store.listRedemptions({ statuses: [...OPEN_STATUSES] })).length;
  } catch (error) {
    console.error("Couldn't count the requests that need action:", error instanceof Error ? error.name : typeof error);
    return null;
  }
}
