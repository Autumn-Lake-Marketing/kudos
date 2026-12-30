/**
 * The daily QR run (step 8): rate limit counters older than 2 days are deleted (newer ones stay);
 * waiting notes nobody was told about (10+ minutes old, no moderator DM saved) are DMed once;
 * once per local day (the run marker, given back if the run fails; force runs again); without
 * Slack it only prunes; the route needs the cron secret.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person } from "@/lib/domain/types";
import { ensurePeople } from "@/lib/people/sync";
import { runQrRecognition } from "@/lib/qr/cron";
import { newQrToken } from "@/lib/qr/token";
import { setup } from "../slack/fixtures";

let env: ReturnType<typeof setup>;
let people: Map<string, Person>;
const NOW = new Date("2026-12-02T05:45:00Z");
const TZ = "Asia/Hebron";
let n = 0;

async function waitingNote(minutesAgo: number) {
  const codeId = await env.store.saveQrCode(null, { label: "Desk", mode: "external", moderated: true, scope: "everyone", groupIds: [], personIds: [], headline: null, prompt: null, active: true, token: newQrToken() });
  const sent = await env.store.submitQr({ codeId, mode: "external", requestKey: `cron-key-${(n += 1).toString().padStart(10, "0")}`, clientHash: "cron-hash-0000000001", recipientIds: [people.get("U0ALICE")!.id], message: "Thanks!", name: "Dana", timeZone: TZ });
  if (sent.kind !== "recognition") throw new Error("expected a note");
  const row = env.store.qrRecognitions.find((r) => r.id === sent.recognition.id)!;
  row.createdAt = new Date(NOW.getTime() - minutesAgo * 60_000);
  return row;
}

beforeEach(async () => {
  env = setup();
  people = await ensurePeople(env.deps, ["U0ALICE", "U0CARA"]);
  await env.store.setRole(people.get("U0CARA")!.id, "admin");
  env.store.now = () => NOW;
});
afterEach(() => vi.unstubAllEnvs());

describe("the daily QR run", () => {
  it("prunes rate events older than 2 days and keeps the rest", async () => {
    const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
    env.store.qrRateEvents.push({ bucket: "code:a", kind: "submit", at: ago(49) }, { bucket: "code:a", kind: "lookup", at: ago(72) }, { bucket: "code:a", kind: "submit", at: ago(47) });
    const result = await runQrRecognition(env.deps, { now: NOW, timeZone: TZ });
    expect(result).toMatchObject({ status: "ran", pruned: 2, detail: "Removed 2 old rate limit events." });
    expect(env.store.qrRateEvents.map((e) => e.at)).toEqual([ago(47)]);
  });

  it("DMs moderators about untold waiting notes once (10+ minutes old); fresh ones and told ones are left", async () => {
    const untold = await waitingNote(30);
    const fresh = await waitingNote(2);
    const told = await waitingNote(60);
    await env.store.saveQrAdminMessage({ recognitionId: told.id, channel: "D0CARA", ts: "1.1" });
    const result = await runQrRecognition(env.deps, { now: NOW, timeZone: TZ });
    expect(result.moderatorsTold).toBe(1);
    expect(env.slack.posted.map((p) => p.channel)).toEqual(["U0CARA"]);
    expect(await env.store.listQrAdminMessages(untold.id)).toHaveLength(1);
    expect(await env.store.listQrAdminMessages(fresh.id)).toHaveLength(0);
    // The next day it isn't DMed again.
    const next = new Date(NOW.getTime() + 86_400_000);
    env.store.now = () => next;
    expect((await runQrRecognition(env.deps, { now: next, timeZone: TZ })).moderatorsTold).toBe(1); // only the one that was fresh
    expect(env.slack.posted).toHaveLength(2);
  });

  it("once per local day; force runs again; the marker is given back when the run fails", async () => {
    expect((await runQrRecognition(env.deps, { now: NOW, timeZone: TZ })).status).toBe("ran");
    expect((await runQrRecognition(env.deps, { now: NOW, timeZone: TZ })).status).toBe("skipped");
    expect((await runQrRecognition(env.deps, { now: NOW, timeZone: TZ, force: true })).status).toBe("ran");
    const tomorrow = new Date(NOW.getTime() + 86_400_000);
    vi.spyOn(env.store, "pruneQrRateEvents").mockRejectedValueOnce(new Error("db down"));
    await expect(runQrRecognition(env.deps, { now: tomorrow, timeZone: TZ })).rejects.toThrow("db down");
    expect((await runQrRecognition(env.deps, { now: tomorrow, timeZone: TZ })).status).toBe("ran");
  });

  it("reposts at most 20 approved notes a run, oldest approval first; the rest the next run", async () => {
    const tamar = people.get("U0CARA")!;
    const notes = [];
    for (let i = 0; i < 22; i++) notes.push(await waitingNote(60));
    for (const [i, r] of notes.entries()) {
      await env.store.moderateQr({ recognitionId: r.id, adminPersonId: tamar.id, decision: "approve", note: null, actor: "cara", timeZone: TZ });
      r.moderatedAt = new Date(NOW.getTime() - (60 - i) * 60_000);
    }
    const first = await runQrRecognition(env.deps, { now: NOW, timeZone: TZ });
    expect(first.reposted).toBe(20);
    expect(notes.slice(0, 20).every((r) => r.slackMessageTs)).toBe(true);
    expect(notes.slice(20).some((r) => r.slackMessageTs)).toBe(false);
    expect((await runQrRecognition(env.deps, { now: NOW, timeZone: TZ, force: true })).reposted).toBe(2);
  });

  it("without Slack it only prunes", async () => {
    await waitingNote(30);
    const result = await runQrRecognition({ store: env.store, slack: null }, { now: NOW, timeZone: TZ });
    expect(result).toMatchObject({ status: "ran", moderatorsTold: 0 });
  });

  it("the route needs the cron secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-for-tests");
    const { GET } = await import("@/app/api/cron/qr-recognition/route");
    expect((await GET(new Request("https://kudos.example.com/api/cron/qr-recognition"))).status).toBe(401);
    expect((await GET(new Request("https://kudos.example.com/api/cron/qr-recognition", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
  });
});
