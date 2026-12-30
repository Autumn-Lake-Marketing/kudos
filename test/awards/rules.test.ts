/** Spot awards and challenges, pure rules: budget windows in the time zone, budget words, who may give, the form checks, claim rules and evidence files. */
import { describe, expect, it } from "vitest";
import {
  awardLabel,
  awardMessageProblem,
  awardPointsLine,
  awardProblem,
  awardWindow,
  budgetLeft,
  budgetLine,
  canGiveAward,
  givableAwards,
  usedInWindow,
  type AwardInput,
} from "@/lib/awards/rules";
import { checkEvidenceFile, cleanFileName, evidencePath, isOwnEvidencePath, MAX_EVIDENCE_BYTES, sniffEvidenceType } from "@/lib/challenges/evidence";
import {
  alreadyReviewedText,
  challengePointsLine,
  challengeProblem,
  challengeWindow,
  claimProblem,
  claimRefusal,
  claimRefusalText,
  inAudience,
  isEvidenceUrl,
  reviewProblem,
  type ChallengeInput,
} from "@/lib/challenges/rules";

const TZ = "Asia/Hebron";

describe("award budget windows", () => {
  it("quarterly: a give just before local midnight on Dec 31 is Q4, just after is Q1 (UTC+2 in winter)", () => {
    const before = awardWindow(new Date("2026-12-31T21:59:59Z"), TZ, "quarterly");
    const after = awardWindow(new Date("2026-12-31T22:00:00Z"), TZ, "quarterly");
    expect(before.start!.toISOString()).toBe("2026-09-30T21:00:00.000Z"); // Oct 1 local, still UTC+3
    expect(before.end!.toISOString()).toBe("2026-12-31T22:00:00.000Z");
    expect(after.start!.toISOString()).toBe("2026-12-31T22:00:00.000Z");
    expect(after.resetsOn).toEqual({ year: 2027, month: 4, day: 1 });
  });

  it("monthly, yearly and manual", () => {
    expect(awardWindow(new Date("2026-11-30T12:00:00Z"), TZ, "monthly").start!.toISOString()).toBe("2026-10-31T22:00:00.000Z");
    const year = awardWindow(new Date("2026-06-15T12:00:00Z"), TZ, "yearly");
    expect(year.start!.toISOString()).toBe("2025-12-31T22:00:00.000Z");
    expect(year.resetsOn).toEqual({ year: 2027, month: 1, day: 1 });
    expect(awardWindow(new Date(), TZ, "manual")).toEqual({ start: null, end: null, resetsOn: null });
    const reset = new Date("2026-11-02T10:00:00Z");
    expect(awardWindow(new Date(), TZ, "manual", reset).start).toEqual(reset);
  });

  it("counts grants in the window and words what's left", () => {
    const w = awardWindow(new Date("2026-11-30T12:00:00Z"), TZ, "quarterly");
    const grants = [{ createdAt: new Date("2026-09-30T20:59:59Z") }, { createdAt: new Date("2026-09-30T21:00:00Z") }, { createdAt: new Date("2026-11-01T00:00:00Z") }];
    expect(usedInWindow(grants, w)).toBe(2);
    expect(usedInWindow(grants, { start: null })).toBe(3);
    expect(budgetLeft({ budgetCount: 4 }, 1)).toBe(3);
    expect(budgetLeft({ budgetCount: 4 }, 9)).toBe(0);
    expect(budgetLeft({ budgetCount: null }, 9)).toBeNull();
    expect(budgetLine({ budgetCount: 4, period: "quarterly" }, 1)).toBe("3 of 4 left this quarter");
    expect(budgetLine({ budgetCount: 4, period: "quarterly" }, 4, w)).toBe("None left this quarter (resets Jan 1)");
    expect(budgetLine({ budgetCount: 2, period: "manual" }, 2)).toBe("None left until a super admin resets it");
    expect(budgetLine({ budgetCount: null, period: "monthly" }, 7)).toBe("No limit");
  });
});

describe("who may give an award", () => {
  const award = { giverIds: ["p-giver"], active: true, archivedAt: null, sortOrder: 0, name: "Star" };
  it("delegated givers and admins; nobody for an inactive or archived award", () => {
    expect(canGiveAward(award, "p-giver", false)).toBe(true);
    expect(canGiveAward(award, "p-member", false)).toBe(false);
    expect(canGiveAward(award, "p-admin", true)).toBe(true);
    expect(canGiveAward({ ...award, active: false }, "p-giver", false)).toBe(false);
    expect(canGiveAward({ ...award, archivedAt: new Date() }, "p-admin", true)).toBe(false);
    const list = [award, { ...award, name: "Other", giverIds: [], sortOrder: 1 }];
    expect(givableAwards(list, "p-giver", false).map((a) => a.name)).toEqual(["Star"]);
    expect(givableAwards(list, "p-admin", true).map((a) => a.name)).toEqual(["Star", "Other"]);
  });

  it("labels, points lines (none with points off) and message checks", () => {
    expect(awardLabel({ name: "Star", emoji: "" })).toBe("🏆 Star");
    expect(awardLabel({ name: "Star", emoji: ":star:" })).toBe("⭐ Star");
    expect(awardLabel({ name: "Star", emoji: ":unknown_code:" })).toBe("🏆 Star");
    expect(awardLabel({ name: "Star", emoji: "🦄" })).toBe("🦄 Star");
    expect(awardPointsLine(50, true)).toBe("50 points");
    expect(awardPointsLine(50, false)).toBeNull();
    expect(awardPointsLine(0, true)).toBeNull();
    expect(awardMessageProblem("  ")).toMatch(/Say why/);
    expect(awardMessageProblem("Great work")).toBeNull();
    expect(awardMessageProblem("é".repeat(1000))).toBeNull();
    expect(awardMessageProblem("x".repeat(1001))).toMatch(/Say why/);
  });

  it("awardProblem() uses the database's words", () => {
    const ok: AwardInput = { name: "Star", emoji: ":star:", description: "", points: 10, budgetCount: 3, period: "quarterly", active: true };
    expect(awardProblem(ok)).toBeNull();
    expect(awardProblem({ ...ok, name: " " })).toBe("Give the award a name (up to 60 characters)");
    expect(awardProblem({ ...ok, points: -1 })).toMatch(/0 to 100,000/);
    expect(awardProblem({ ...ok, points: 100_001 })).toMatch(/0 to 100,000/);
    expect(awardProblem({ ...ok, budgetCount: 0 })).toMatch(/1 to 1,000/);
    expect(awardProblem({ ...ok, budgetCount: null })).toBeNull();
    expect(awardProblem({ ...ok, period: "weekly" as never })).toMatch(/monthly, quarterly, yearly or manual/);
  });
});

describe("challenge rules", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const live = { status: "live" as const, startsAt: null, endsAt: null, liveAt: new Date("2026-12-01T00:00:00Z"), audience: "everyone" as const, groupIds: [], maxClaimsPerPerson: 1 };

  it("the window: upcoming, open, ended (by date or status), drafts and archived never open", () => {
    expect(challengeWindow(live, now)).toBe("open");
    expect(challengeWindow({ ...live, startsAt: new Date("2026-12-11T00:00:00Z") }, now)).toBe("upcoming");
    expect(challengeWindow({ ...live, endsAt: now }, now)).toBe("ended");
    expect(challengeWindow({ ...live, status: "ended" }, now)).toBe("ended");
    expect(challengeWindow({ ...live, status: "draft" }, now)).toBe("draft");
    expect(challengeWindow({ ...live, status: "archived" }, now)).toBe("archived");
  });

  it("audience and the per-person limit (waiting and approved count; rejected and withdrawn don't)", () => {
    const groups = { ...live, audience: "groups" as const, groupIds: ["g1"] };
    expect(inAudience(groups, ["g2"])).toBe(false);
    expect(inAudience(groups, ["g2", "g1"])).toBe(true);
    expect(inAudience(live, [])).toBe(true);
    expect(claimRefusal(groups, { now, personGroupIds: [], claims: [] })).toBe("audience");
    expect(claimRefusal(live, { now, personGroupIds: [], claims: [{ status: "submitted" }] })).toBe("limit");
    expect(claimRefusal(live, { now, personGroupIds: [], claims: [{ status: "rejected" }, { status: "withdrawn" }] })).toBeNull();
    expect(claimRefusal({ ...live, maxClaimsPerPerson: 2 }, { now, personGroupIds: [], claims: [{ status: "approved" }] })).toBeNull();
    expect(claimRefusalText("limit", 1)).toBe("You've already claimed this challenge");
    expect(claimRefusalText("limit", 3)).toBe("You've already claimed this challenge 3 times, the most it allows");
  });

  it("evidence: required needs a link or file, https links only, none takes none", () => {
    expect(claimProblem({ evidence: "required" }, { note: "", url: null, file: false })).toMatch(/needs evidence/);
    expect(claimProblem({ evidence: "required" }, { note: "", url: null, file: true })).toBeNull();
    expect(claimProblem({ evidence: "required" }, { note: "", url: "https://example.com/x", file: false })).toBeNull();
    expect(claimProblem({ evidence: "optional" }, { note: "", url: "http://example.com", file: false })).toMatch(/https/);
    expect(claimProblem({ evidence: "none" }, { note: "", url: "https://example.com", file: false })).toMatch(/doesn't take evidence/);
    expect(claimProblem({ evidence: "none" }, { note: "x".repeat(1001), url: null, file: false })).toMatch(/1,000/);
    expect(isEvidenceUrl("https://example.com/a b")).toBe(false);
    expect(isEvidenceUrl(`https://example.com/${"a".repeat(500)}`)).toBe(false);
  });

  it("challengeProblem(), points lines (none with points off) and review checks", () => {
    const ok: ChallengeInput = { title: "Steps", description: "", evidence: "none", evidencePrompt: "", audience: "everyone", startsAt: null, endsAt: null, maxClaimsPerPerson: 1, announce: true, postCompletions: false };
    expect(challengeProblem(ok)).toBeNull();
    expect(challengeProblem({ ...ok, startsAt: new Date("2026-12-02"), endsAt: new Date("2026-12-01") })).toMatch(/end date comes after/);
    expect(challengeProblem({ ...ok, maxClaimsPerPerson: 0 })).toMatch(/1 to 100/);
    expect(challengeProblem({ ...ok, points: 1.5 })).toMatch(/0 to 100,000/);
    expect(challengePointsLine(25, true)).toBe("25 points when approved");
    expect(challengePointsLine(25, false)).toBeNull();
    expect(reviewProblem("reject", " ")).toMatch(/Say why/);
    expect(reviewProblem("approve", "")).toBeNull();
    expect(alreadyReviewedText({ status: "approved" }, "Dana")).toBe("Already approved by Dana. Nothing changed.");
    expect(alreadyReviewedText({ status: "withdrawn" }, null)).toMatch(/withdrew/);
  });
});

describe("evidence files", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);
  const text = (s: string) => new Uint8Array([...new TextEncoder().encode(s), ...new Array(16).fill(0)]);

  it("the type comes from the bytes: PNG, JPEG, WebP and PDF only", () => {
    expect(sniffEvidenceType(bytes(0x89, 0x50, 0x4e, 0x47))).toBe("image/png");
    expect(sniffEvidenceType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffEvidenceType(text("RIFF\0\0\0\0WEBP"))).toBe("image/webp");
    expect(sniffEvidenceType(text("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffEvidenceType(text("GIF89a"))).toBeNull();
    expect(sniffEvidenceType(text("<svg xmlns"))).toBeNull();
    expect(sniffEvidenceType(text("<html>"))).toBeNull();
  });

  it("checks the size first, then the bytes (never the name or claimed type)", async () => {
    const pdf = new Blob([text("%PDF-1.4 hello")], { type: "image/png" });
    expect(await checkEvidenceFile(pdf)).toEqual({ ok: true, contentType: "application/pdf" });
    const fakePng = new Blob([text("<script>alert(1)</script>")], { type: "image/png" });
    expect(await checkEvidenceFile(fakePng)).toEqual({ ok: false, message: "Attach a PNG, JPG, WebP or PDF file." });
    const big = new Blob([new Uint8Array(MAX_EVIDENCE_BYTES + 1)]);
    expect(await checkEvidenceFile(big)).toEqual({ ok: false, message: "That file is over 3.75 MB. Attach a smaller one, or add a link instead." });
    expect(MAX_EVIDENCE_BYTES).toBeLessThan(4 * 1024 * 1024);
    expect(await checkEvidenceFile(new Blob([]))).toMatchObject({ ok: false });
  });

  it("paths live under the person's own folder; names are tidied", () => {
    const person = "8c000000-0000-4000-8000-000000000001";
    const file = "0b5f1d3e-7c2a-4c1b-9a6e-1f2d3c4b5a69";
    const path = evidencePath(person, file, "application/pdf");
    expect(path).toBe(`claims/${person}/${file}.pdf`);
    expect(isOwnEvidencePath(path, person)).toBe(true);
    expect(isOwnEvidencePath(path, "8c000000-0000-4000-8000-000000000002")).toBe(false);
    expect(isOwnEvidencePath(`claims/${person}/../x.pdf`, person)).toBe(false);
    expect(cleanFileName("  my\u0000 proof\n.pdf ")).toBe("my proof.pdf");
    expect(cleanFileName("")).toBe("evidence");
    expect([...cleanFileName("é".repeat(300))]).toHaveLength(200);
  });
});
