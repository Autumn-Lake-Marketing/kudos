/**
 * MemoryStore mirrors the QR functions (demo mode and the app tests rely on it): codes, rate
 * limits, submit (external pending, internal kudos without points, repeats, the spam block),
 * moderation (one decision; approve of a teammate's note makes one kudos), the post saved once,
 * visitor notes for members (no email) and the analytics counts.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/data/memory-store";
import { PointsRuleError } from "@/lib/data/store";
import { buildFakeData } from "@/lib/seed/fake-data";
import { newQrToken } from "@/lib/qr/token";

let store: MemoryStore;
const byEmail = (email: string) => store.people.find((p) => p.email === email)!;
const MAYA = "maya.cohen@example.com";
const NOA = "noa.shapiro@example.com";
const OMAR = "omar.haddad@example.com";
let n = 0;
const key = () => `memory-key-${(n += 1).toString().padStart(8, "0")}`;
const hash = (i = 1) => `memory-hash-${i.toString().padStart(8, "0")}`;

beforeEach(() => {
  store = MemoryStore.fromFakeData(buildFakeData(), new Date());
  store.giving.set(byEmail(OMAR).id, { personId: byEmail(OMAR).id, canGive: null, allowance: null, resetPeriod: null, lastResetAt: null, role: "admin" } as never);
});

const saveCode = (over: Record<string, unknown> = {}) =>
  store.saveQrCode(null, { label: "Front desk", mode: "external", moderated: true, scope: "everyone", groupIds: [], personIds: [], headline: null, prompt: null, active: true, token: newQrToken(), ...over });

describe("MemoryStore: QR recognition", () => {
  it("codes: external always moderated, token lookup, rotate kills the old token, switch off", async () => {
    const id = await saveCode({ moderated: false });
    const code = (await store.getQrCode(id))!;
    expect(code.moderated).toBe(true);
    expect((await store.getQrCodeByToken(code.token))?.id).toBe(id);
    expect(await store.getQrCodeByToken("not-a-token")).toBeNull();
    const next = newQrToken();
    await store.rotateQrCode(id, next);
    expect(await store.getQrCodeByToken(code.token)).toBeNull();
    expect((await store.getQrCodeByToken(next))?.rotatedAt).toBeInstanceOf(Date);
    expect(await store.setQrCodeActive(id, false)).toEqual({ changed: true });
    expect(await store.setQrCodeActive(id, false)).toEqual({ changed: false });
    await expect(store.saveQrCode(null, { ...code, scope: "people", personIds: [], token: newQrToken() })).rejects.toThrow(/Pick at least one person/);
  });

  it("rate limits: all or nothing, per kind; prune keeps 2 days", async () => {
    const rules = [
      { bucket: "client:c:h", limit: 1, seconds: 60 },
      { bucket: "code:c", limit: 5, seconds: 60 },
    ];
    expect(await store.takeQrRate("submit", rules)).toBeNull();
    expect(await store.takeQrRate("submit", rules)).toBe("client:c:h");
    expect(store.qrRateEvents.filter((e) => e.bucket === "code:c")).toHaveLength(1);
    expect(await store.takeQrRate("lookup", rules)).toBeNull();
    store.qrRateEvents[0]!.at = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    expect(await store.pruneQrRateEvents()).toBe(1);
  });

  it("submit: a visitor's note waits; a repeat returns it; an unmoderated internal code makes a kudos without points", async () => {
    const ext = await saveCode();
    const k = key();
    const sent = { codeId: ext, mode: "external" as const, requestKey: k, clientHash: hash(), recipientIds: [byEmail(MAYA).id], message: "Thanks!", name: "Dana", org: "Acme", email: "dana@example.com", timeZone: "Asia/Hebron" };
    const first = await store.submitQr(sent);
    expect(first).toMatchObject({ kind: "recognition", created: true, recognition: { status: "pending", submitterEmail: "dana@example.com" } });
    expect(await store.submitQr(sent)).toMatchObject({ kind: "recognition", created: false });
    const internal = await saveCode({ mode: "internal", moderated: false });
    const ledger = store.ledger.length;
    const made = await store.submitQr({ codeId: internal, mode: "internal", requestKey: key(), clientHash: hash(), recipientIds: [byEmail(MAYA).id], message: "<!here> nice", giverId: byEmail(NOA).id, timeZone: "Asia/Hebron" });
    expect(made).toMatchObject({ kind: "kudos", created: true, kudos: { source: "qr", message: "&lt;!​here&gt; nice" } });
    expect(store.ledger.length).toBe(ledger);
    await expect(store.submitQr({ codeId: internal, mode: "internal", requestKey: key(), clientHash: hash(), recipientIds: [byEmail(NOA).id], message: "me", giverId: byEmail(NOA).id, timeZone: "Asia/Hebron" })).rejects.toThrow(PointsRuleError);
  });

  it("moderation: one decision; spam blocks the client on that code for 24 hours; the post is saved once", async () => {
    const ext = await saveCode();
    const send = (h: number) => store.submitQr({ codeId: ext, mode: "external", requestKey: key(), clientHash: hash(h), recipientIds: [byEmail(MAYA).id], message: "Hi", name: "Dana", timeZone: "Asia/Hebron" });
    const a = await send(1);
    if (a.kind !== "recognition") throw new Error("expected a recognition");
    const omar = byEmail(OMAR).id;
    await expect(store.moderateQr({ recognitionId: a.recognition.id, adminPersonId: byEmail(MAYA).id, decision: "approve", note: null, actor: MAYA, timeZone: "Asia/Hebron" })).rejects.toThrow(/Only Kudos admins/);
    expect((await store.moderateQr({ recognitionId: a.recognition.id, adminPersonId: omar, decision: "approve", note: null, actor: OMAR, timeZone: "Asia/Hebron" })).acted).toBe(true);
    expect((await store.moderateQr({ recognitionId: a.recognition.id, adminPersonId: omar, decision: "spam", note: null, actor: OMAR, timeZone: "Asia/Hebron" })).acted).toBe(false);
    expect(await store.setQrPost(a.recognition.id, "C0KUDOS", "1.1")).toBe(true);
    expect(await store.setQrPost(a.recognition.id, "C0KUDOS", "1.2")).toBe(false);
    const b = await send(2);
    if (b.kind !== "recognition") throw new Error("expected a recognition");
    await store.moderateQr({ recognitionId: b.recognition.id, adminPersonId: omar, decision: "spam", note: "ads", actor: OMAR, timeZone: "Asia/Hebron" });
    await expect(send(2)).rejects.toThrow(/try again later/);
    expect((await send(3)).created).toBe(true);
  });

  it("approving a teammate's note makes one kudos; visitor notes for members carry no email; analytics counts", async () => {
    const internal = await saveCode({ mode: "internal", moderated: true });
    const sent = await store.submitQr({ codeId: internal, mode: "internal", requestKey: key(), clientHash: hash(), recipientIds: [byEmail(MAYA).id], message: "Great demo", giverId: byEmail(NOA).id, timeZone: "Asia/Hebron" });
    if (sent.kind !== "recognition") throw new Error("expected a recognition");
    await expect(store.moderateQr({ recognitionId: sent.recognition.id, adminPersonId: byEmail(NOA).id, decision: "approve", note: null, actor: NOA, timeZone: "Asia/Hebron" })).rejects.toThrow();
    const done = await store.moderateQr({ recognitionId: sent.recognition.id, adminPersonId: byEmail(OMAR).id, decision: "approve", note: null, actor: OMAR, timeZone: "Asia/Hebron" });
    expect(done.kudos).toMatchObject({ source: "qr", giverId: byEmail(NOA).id });
    expect(store.kudos.filter((k) => k.source === "qr")).toHaveLength(1);
    const ext = await saveCode();
    const v = await store.submitQr({ codeId: ext, mode: "external", requestKey: key(), clientHash: hash(), recipientIds: [byEmail(MAYA).id], message: "Lovely", name: "Dana", org: "Acme", email: "dana@example.com", timeZone: "Asia/Hebron" });
    if (v.kind !== "recognition") throw new Error("expected a recognition");
    await store.moderateQr({ recognitionId: v.recognition.id, adminPersonId: byEmail(OMAR).id, decision: "approve", note: null, actor: OMAR, timeZone: "Asia/Hebron" });
    const seen = await store.listVisitorRecognitions({ recipientId: byEmail(MAYA).id });
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain("dana@example.com");
    expect(await store.qrCounts({ from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000) })).toEqual({ internal: 1, external: 1, waiting: 0 });
  });
});
