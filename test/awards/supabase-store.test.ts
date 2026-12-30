/** SupabaseStore for groups, awards and challenges against the PostgREST fake: what each call sends and how rows map back. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { PointsRuleError } from "@/lib/data/store";
import { SupabaseStore } from "@/lib/data/supabase-store";
import { FakeSupabase } from "../fake-supabase";

const make = () => {
  const db = new FakeSupabase();
  return { db, store: new SupabaseStore(db as unknown as SupabaseClient) };
};
const GRANT = {
  id: "g1",
  award_id: "a1",
  recipient_id: "p2",
  giver_id: "p1",
  message: "Thanks",
  points: 50,
  period_start: "-infinity",
  slack_channel_id: null,
  slack_message_ts: null,
  created_at: "2026-12-01T10:00:00Z",
};
const CLAIM = {
  id: "c1",
  challenge_id: "ch1",
  person_id: "p2",
  note: "",
  evidence_url: null,
  evidence_path: null,
  evidence_name: null,
  status: "submitted",
  points: 0,
  reviewed_by: null,
  reviewed_by_person_id: null,
  review_note: null,
  reviewed_at: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

describe("SupabaseStore awards and challenges", () => {
  it("gives through kudos_give_award with the time zone, and maps '-infinity' to no period start", async () => {
    const { db, store } = make();
    db.rpcs.set("kudos_give_award", () => ({ given: true, grant: GRANT, budgetLeft: 3 }));
    const r = await store.giveAward({ awardId: "a1", giverId: "p1", recipientId: "p2", message: "Thanks", requestKey: "form-key-0001", timeZone: "Asia/Hebron" });
    expect(db.calls.at(-1)!.payload).toEqual({ p_award: "a1", p_giver: "p1", p_recipient: "p2", p_message: "Thanks", p_key: "form-key-0001", p_timezone: "Asia/Hebron" });
    expect(r).toEqual({ given: true, budgetLeft: 3, grant: expect.objectContaining({ id: "g1", points: 50, periodStart: null, createdAt: new Date("2026-12-01T10:00:00Z") }) });
    db.rpcs.set("kudos_give_award", () => ({ given: false, grant: { ...GRANT, period_start: "2026-09-30T21:00:00+00:00" }, budgetLeft: null }));
    expect((await store.giveAward({ awardId: "a1", giverId: "p1", recipientId: "p2", message: "Thanks", requestKey: "form-key-0001", timeZone: "UTC" })).grant.periodStart).toEqual(new Date("2026-09-30T21:00:00Z"));
    db.rpcs.set("kudos_give_award", () => {
      throw { message: "No Culture Champion awards left this quarter", code: "P0001" };
    });
    await expect(store.giveAward({ awardId: "a1", giverId: "p1", recipientId: "p2", message: "x", requestKey: "form-key-0002", timeZone: "UTC" })).rejects.toBeInstanceOf(PointsRuleError);
  });

  it("saves awards and challenges with only what's given (points and givers left out are kept)", async () => {
    const { db, store } = make();
    const sent: Record<string, unknown>[] = [];
    db.rpcs.set("kudos_save_award", (args) => (sent.push(args.p as Record<string, unknown>), "a1"));
    await store.saveAward(null, { name: "Star", emoji: "", description: "", points: 10, budgetCount: null, period: "monthly", active: true });
    expect(sent[0]).not.toHaveProperty("giverIds");
    await store.saveAward("a1", { name: "Star", emoji: "", description: "", points: 10, budgetCount: 4, period: "monthly", active: true, giverIds: ["p1"] });
    expect(sent[1]).toMatchObject({ budgetCount: 4, giverIds: ["p1"] });
    db.rpcs.set("kudos_save_challenge", (args) => (sent.push(args.p as Record<string, unknown>), "ch1"));
    await store.saveChallenge("ch1", { title: "Steps", description: "", evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: new Date("2026-12-01T00:00:00Z"), endsAt: null, maxClaimsPerPerson: 1, announce: true, postCompletions: false });
    expect(sent[2]).not.toHaveProperty("points");
    expect(sent[2]).not.toHaveProperty("groupIds");
    expect(sent[2]).toMatchObject({ startsAt: "2026-12-01T00:00:00.000Z", endsAt: null });
  });

  it("claims: submit, review and withdraw send the server-matched ids; claim rows never select the form's key", async () => {
    const { db, store } = make();
    db.rpcs.set("kudos_submit_challenge_claim", () => ({ submitted: true, claim: CLAIM }));
    await store.submitChallengeClaim({ challengeId: "ch1", personId: "p2", note: "", evidenceUrl: null, evidencePath: null, evidenceName: null, requestKey: "form-key-0003" });
    expect(db.calls.at(-1)!.payload).toEqual({ p_challenge: "ch1", p_person: "p2", p_note: "", p_evidence_url: null, p_evidence_path: null, p_evidence_name: null, p_key: "form-key-0003" });
    db.rpcs.set("kudos_review_challenge_claim", () => ({ acted: false, claim: { ...CLAIM, status: "approved", reviewed_by_person_id: "p9", reviewed_at: "2026-12-02T10:00:00Z" } }));
    const r = await store.reviewChallengeClaim({ claimId: "c1", adminPersonId: "p1", decision: "approve", note: null, actor: "head@example.com" });
    expect(r).toMatchObject({ acted: false, claim: { status: "approved", reviewedByPersonId: "p9", reviewedAt: new Date("2026-12-02T10:00:00Z") } });
    db.table("kudos_challenge_claims").push({ ...CLAIM, request_key: "secret-key" });
    const claims = await store.listChallengeClaims({ personId: "p2" });
    expect(claims).toHaveLength(1);
    expect(db.calls.at(-1)!.select).not.toContain("request_key");
    expect(claims[0]).not.toHaveProperty("requestKey");
  });

  it("lists grants newest first with the filters; ends due challenges; card ts saved only while none is", async () => {
    const { db, store } = make();
    db.table("kudos_award_grants").push(GRANT, { ...GRANT, id: "g2", created_at: "2026-12-02T10:00:00Z", period_start: null });
    expect((await store.listAwardGrants({ recipientId: "p2", from: new Date("2026-12-01T12:00:00Z") })).map((g) => g.id)).toEqual(["g2"]);
    await store.setAwardGrantMessage("g1", "C0KUDOS1", "1700000000.000100");
    expect(db.calls.at(-1)!.filters).toContainEqual({ op: "is", column: "slack_message_ts", value: null });
    db.rpcs.set("kudos_end_due_challenges", () => ["ch1", "ch2"]);
    expect(await store.endDueChallenges()).toEqual(["ch1", "ch2"]);
  });
});
