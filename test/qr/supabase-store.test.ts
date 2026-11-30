/**
 * SupabaseStore's QR reads against the paging fake (PostgREST answers at most 1,000 rows): which
 * notes already have a moderator DM is read page by page, so a note with many moderators never
 * hides others (review round 2, Codex F3).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { FakeSupabase } from "../fake-supabase";

describe("SupabaseStore: QR moderator messages", () => {
  it("reads every page: 100 notes × 12 moderators (1,200 rows) are all found", async () => {
    const db = new FakeSupabase();
    const store = new SupabaseStore(db as unknown as SupabaseClient);
    const ids = Array.from({ length: 100 }, (_, i) => `9b000000-0000-4000-8000-${i.toString().padStart(12, "0")}`);
    let n = 0;
    db.tables.set(
      "kudos_qr_admin_messages",
      ids.flatMap((id) => Array.from({ length: 12 }, (_, m) => ({ id: `row-${(n += 1).toString().padStart(6, "0")}`, recognition_id: id, channel: `D0MOD${m}`, ts: `1.${m}` }))),
    );
    const told = await store.qrRecognitionsWithMessages(ids);
    expect(told.size).toBe(100);
  });
});
