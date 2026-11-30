/**
 * SupabaseStore's QR reads against the paging fake (PostgREST answers at most 1,000 rows): which
 * notes already have a moderator DM is read page by page, so a note with many moderators never
 * hides others (review round 2, Codex F3); a decision reads the note before the RPC and nothing
 * after it, so a failed read can't hide a decision that went through (review round 4, Codex F6).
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

describe("SupabaseStore: QR moderation", () => {
  it("reads the note before deciding and nothing after: a read failing after the RPC can't lose the decision", async () => {
    const db = new FakeSupabase();
    const store = new SupabaseStore(db as unknown as SupabaseClient);
    const id = "9c000000-0000-4000-8000-000000000001";
    const row = {
      id,
      qr_code_id: "9c000000-0000-4000-8000-0000000000c0",
      mode: "external",
      giver_id: null,
      submitter_name: "Dana",
      submitter_org: null,
      submitter_email: null,
      message: "Thanks!",
      status: "pending",
      moderated_by: null,
      moderated_by_person_id: null,
      moderated_at: null,
      note: null,
      kudos_id: null,
      slack_channel_id: null,
      slack_message_ts: null,
      client_hash: "hash-000000000000001",
      created_at: "2026-12-01T10:00:00Z",
      kudos_external_recipients: [{ person_id: "9c000000-0000-4000-8000-0000000000a1" }, { person_id: "9c000000-0000-4000-8000-0000000000a2" }],
    };
    db.tables.set("kudos_external_recognitions", [row]);
    let decided = false;
    const from = db.from.bind(db);
    (db as unknown as { from: typeof db.from }).from = (table: string) => {
      if (decided) throw new Error("connection lost");
      return from(table);
    };
    db.rpcs.set("kudos_qr_moderate", () => {
      decided = true;
      return { acted: true, recognition: { ...row, status: "approved", moderated_at: "2026-12-01T11:00:00Z", moderated_by_person_id: "9c000000-0000-4000-8000-0000000000b1" }, kudos: null };
    });
    const done = await store.moderateQr({ recognitionId: id, adminPersonId: "9c000000-0000-4000-8000-0000000000b1", decision: "approve", note: null, actor: "admin", timeZone: "Asia/Hebron" });
    expect(done.acted).toBe(true);
    expect(done.recognition).toMatchObject({ id, status: "approved", recipientIds: ["9c000000-0000-4000-8000-0000000000a1", "9c000000-0000-4000-8000-0000000000a2"] });
  });
});
