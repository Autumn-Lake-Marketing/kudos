import "server-only";
import { getUserStore } from "@/lib/data";

/**
 * How many Coach drafts wait for an admin (the Coach drafts badge), read through the signed-in
 * admin's own store (row level security: admins only). Only called for someone with the Admin
 * section. A failed read is no badge (null), never a broken page.
 */
export async function coachDraftsWaitingCount(): Promise<number | null> {
  try {
    return await (await getUserStore()).pendingCoachDraftCount();
  } catch (error) {
    console.error("Couldn't count the waiting Coach drafts:", error instanceof Error ? error.name : typeof error);
    return null;
  }
}
