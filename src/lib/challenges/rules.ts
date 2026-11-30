/**
 * Challenges, as pure rules: the claim window (database clock in Postgres, `now` here), the
 * audience (everyone, or members of the challenge's groups), the claims-per-person limit and the
 * evidence a claim needs. kudos_submit_challenge_claim() and kudos_save_challenge() check the same
 * in Postgres (and MemoryStore mirrors them), so these are for the forms and the lists: what
 * someone can do, and the words for why not.
 */
import type { Challenge, ChallengeAudience, ChallengeClaim, ChallengeEvidence, ChallengeStatus, ClaimStatus } from "@/lib/domain/types";

export const MAX_CHALLENGE_TITLE = 80;
export const MAX_CHALLENGE_DESCRIPTION = 2000;
export const MAX_EVIDENCE_PROMPT = 300;
export const MAX_CLAIM_NOTE = 1000;
export const MAX_EVIDENCE_URL = 500;
export const MAX_REVIEW_NOTE = 500;
export const MAX_CHALLENGE_POINTS = 100_000;
export const MAX_CLAIMS_PER_PERSON = 100;

export const EVIDENCE_LABELS: Readonly<Record<ChallengeEvidence, string>> = {
  none: "No evidence",
  optional: "Evidence optional",
  required: "Evidence required",
};

export const CHALLENGE_STATUS_LABELS: Readonly<Record<ChallengeStatus, string>> = {
  draft: "Draft",
  live: "Live",
  ended: "Ended",
  archived: "Archived",
};

export const CLAIM_STATUS_LABELS: Readonly<Record<ClaimStatus, string>> = {
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Not approved",
  withdrawn: "Withdrawn",
};

/** Claims that count against the per-person limit: waiting and approved (rejected / withdrawn don't). */
export function countsTowardLimit(status: ClaimStatus): boolean {
  return status === "submitted" || status === "approved";
}

/** When claims open: the start date, or when it went live. */
export function opensAt(c: Pick<Challenge, "startsAt" | "liveAt">): Date | null {
  return c.startsAt ?? c.liveAt;
}

export type ChallengeWindow = "draft" | "upcoming" | "open" | "ended" | "archived";

/** Where a challenge stands for claims at `now` (the database decides on its own clock). */
export function challengeWindow(c: Pick<Challenge, "status" | "startsAt" | "endsAt" | "liveAt">, now: Date): ChallengeWindow {
  if (c.status === "draft") return "draft";
  if (c.status === "archived") return "archived";
  if (c.status === "ended") return "ended";
  const from = opensAt(c);
  if (from && now < from) return "upcoming";
  if (c.endsAt && now >= c.endsAt) return "ended";
  return "open";
}

/** In the audience: everyone, or a member of one of its groups. */
export function inAudience(c: Pick<Challenge, "audience" | "groupIds">, personGroupIds: readonly string[]): boolean {
  return c.audience === "everyone" || c.groupIds.some((g) => personGroupIds.includes(g));
}

export type ClaimRefusal = "not_open" | "upcoming" | "ended" | "audience" | "limit";

/** Why this person can't claim it now (null = they can). Mirrors kudos_submit_challenge_claim(). */
export function claimRefusal(
  c: Pick<Challenge, "status" | "startsAt" | "endsAt" | "liveAt" | "audience" | "groupIds" | "maxClaimsPerPerson">,
  input: { now: Date; personGroupIds: readonly string[]; claims: readonly Pick<ChallengeClaim, "status">[] },
): ClaimRefusal | null {
  const window = challengeWindow(c, input.now);
  if (window === "draft" || window === "archived") return "not_open";
  if (window === "upcoming") return "upcoming";
  if (window === "ended") return "ended";
  if (!inAudience(c, input.personGroupIds)) return "audience";
  if (input.claims.filter((x) => countsTowardLimit(x.status)).length >= c.maxClaimsPerPerson) return "limit";
  return null;
}

/** The words for a refusal (the database's, so Slack and the site agree). */
export function claimRefusalText(refusal: ClaimRefusal, max = 1): string {
  switch (refusal) {
    case "not_open":
      return "This challenge isn't open for claims";
    case "upcoming":
      return "This challenge hasn't started yet";
    case "ended":
      return "This challenge has ended";
    case "audience":
      return "This challenge isn't open to you";
    case "limit":
      return max === 1 ? "You've already claimed this challenge" : `You've already claimed this challenge ${max} times, the most it allows`;
  }
}

const charLength = (text: string) => [...text].length;
const HTTPS_URL = /^https:\/\/[^\s<>|]+$/;

/** A claim's evidence link: https only, up to 500 characters. */
export function isEvidenceUrl(url: string): boolean {
  return HTTPS_URL.test(url) && charLength(url) <= MAX_EVIDENCE_URL;
}

/** Why a claim's fields would be refused (the database's words), or null. `file`: a file was attached. */
export function claimProblem(c: Pick<Challenge, "evidence">, input: { note: string; url: string | null; file: boolean }): string | null {
  const url = input.url?.trim() || null;
  if (charLength(input.note.trim()) > MAX_CLAIM_NOTE) return "Keep the note to 1,000 characters";
  if (c.evidence === "none" && (url || input.file)) return "This challenge doesn't take evidence";
  if (url && !isEvidenceUrl(url)) return "The link starts with https:// (up to 500 characters)";
  if (c.evidence === "required" && !url && !input.file) return "This challenge needs evidence: add a link or a file";
  return null;
}

/** What the challenge editor saves (kudos_save_challenge()). */
export interface ChallengeInput {
  title: string;
  description: string;
  /** Left out = keep the saved points (only super admins and owners change them). */
  points?: number;
  evidence: ChallengeEvidence;
  evidencePrompt: string;
  audience: ChallengeAudience;
  /** Left out = keep the groups. */
  groupIds?: string[];
  startsAt: Date | null;
  endsAt: Date | null;
  maxClaimsPerPerson: number;
  announce: boolean;
  postCompletions: boolean;
  /** Admin email (new challenges). */
  actor?: string;
}

/** Why kudos_save_challenge() would refuse this input (the same words), or null. */
export function challengeProblem(input: ChallengeInput): string | null {
  const title = input.title.trim();
  if (charLength(title) < 1 || charLength(title) > MAX_CHALLENGE_TITLE) return "Give the challenge a title (up to 80 characters)";
  if (charLength(input.description) > MAX_CHALLENGE_DESCRIPTION) return "Keep the description to 2,000 characters";
  if (input.points !== undefined && (!Number.isInteger(input.points) || input.points < 0 || input.points > MAX_CHALLENGE_POINTS)) {
    return "Points are a whole number from 0 to 100,000 (0 = no points)";
  }
  if (!["none", "optional", "required"].includes(input.evidence)) return "Pick the evidence: none, optional or required";
  if (charLength(input.evidencePrompt) > MAX_EVIDENCE_PROMPT) return "Keep the evidence prompt to 300 characters";
  if (!["everyone", "groups"].includes(input.audience)) return "Pick who the challenge is for: everyone or groups";
  if (input.startsAt && input.endsAt && input.endsAt <= input.startsAt) return "The end date comes after the start date";
  if (!Number.isInteger(input.maxClaimsPerPerson) || input.maxClaimsPerPerson < 1 || input.maxClaimsPerPerson > MAX_CLAIMS_PER_PERSON) {
    return "Claims per person is a whole number from 1 to 100";
  }
  if (input.groupIds && input.groupIds.length > 100) return "Pick at most 100 groups";
  return null;
}

/** Points words for a challenge, or null with points off or none (no points lines anywhere then). */
export function challengePointsLine(points: number, pointsEnabled: boolean): string | null {
  if (!pointsEnabled || points <= 0) return null;
  return `${points.toLocaleString("en-US")} ${points === 1 ? "point" : "points"} when approved`;
}

/** Why a review would be refused before it's sent (the database's words), or null. */
export function reviewProblem(decision: "approve" | "reject", note: string): string | null {
  const text = note.trim();
  if (charLength(text) > MAX_REVIEW_NOTE) return "Keep the note to 500 characters";
  if (decision === "reject" && !text) return "Say why it wasn't approved";
  return null;
}

/** The text shown to the claimant and admins when a review changed nothing (someone got there first). */
export function alreadyReviewedText(claim: Pick<ChallengeClaim, "status">, reviewer: string | null): string {
  if (claim.status === "withdrawn") return "The claimant withdrew this claim, so nothing changed.";
  const word = claim.status === "approved" ? "approved" : "not approved";
  return `Already ${word}${reviewer ? ` by ${reviewer}` : ""}. Nothing changed.`;
}
