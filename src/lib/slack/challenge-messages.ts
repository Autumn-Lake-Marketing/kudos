/**
 * Challenge messages (Block Kit, our own design): the announcement in the kudos channel with
 * "Submit a claim" (and a link to the site), redrawn without the button once it ends; the "X
 * completed <challenge>" post on approval (a per-challenge toggle). Points words only while points
 * are on.
 */
import { appLink } from "@/lib/config";
import type { Challenge, Person } from "@/lib/domain/types";
import { challengeDatesText } from "@/lib/challenges/form";
import { challengePointsLine, EVIDENCE_LABELS } from "@/lib/challenges/rules";
import { clip, plainText } from "./blockkit";
import type { Block } from "./client";
import { CHALLENGE_CLAIM_ACTION_ID, HOME_LINK_ACTION_ID } from "./ids";
import { escapeMrkdwn, mention } from "./mrkdwn";

const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) } });

export interface AnnouncementInput {
  challenge: Pick<Challenge, "id" | "title" | "description" | "points" | "evidence" | "evidencePrompt" | "audience" | "startsAt" | "endsAt" | "status">;
  /** The names of its groups (audience "groups"). */
  groupNames: string[];
  pointsEnabled: boolean;
  timeZone: string;
}

/**
 * The challenge's details, one per line (dates, who it's for, points, evidence). Once it has ended
 * or is archived there's no "For" line: its groups may have changed or been deleted since.
 */
export function challengeFacts(input: AnnouncementInput): string[] {
  const c = input.challenge;
  const over = c.status === "ended" || c.status === "archived";
  const lines = [`:calendar: ${challengeDatesText(c, input.timeZone)}`];
  if (!over) lines.push(`:busts_in_silhouette: For ${c.audience === "everyone" ? "everyone" : escapeMrkdwn(input.groupNames.join(", ") || "some groups")}`);
  const points = challengePointsLine(c.points, input.pointsEnabled);
  if (points) lines.push(`:gem: ${points}`);
  if (c.evidence !== "none") lines.push(`:paperclip: ${EVIDENCE_LABELS[c.evidence]}${c.evidencePrompt ? `: ${escapeMrkdwn(c.evidencePrompt)}` : ""}`);
  return lines;
}

/** The announcement; once the challenge has ended (or is archived) it says so and has no button. */
export function challengeAnnouncement(input: AnnouncementInput): { text: string; blocks: Block[] } {
  const c = input.challenge;
  const over = c.status === "ended" || c.status === "archived";
  const headline = over ? `:checkered_flag: *Challenge ended: ${escapeMrkdwn(c.title)}*` : `:dart: *New challenge: ${escapeMrkdwn(c.title)}*`;
  const blocks: Block[] = [section(headline)];
  if (c.description.trim()) blocks.push(section(escapeMrkdwn(c.description.trim())));
  blocks.push(section(challengeFacts(input).join("\n")));
  const site = appLink(`/challenges/${c.id}`);
  if (over) {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "This challenge has ended, so it doesn't take claims anymore." }] });
  } else {
    const buttons: Block[] = [{ type: "button", text: plainText("Submit a claim"), action_id: CHALLENGE_CLAIM_ACTION_ID, value: c.id, style: "primary" }];
    if (site) buttons.push({ type: "button", text: plainText("Open on the Kudos site"), action_id: `${HOME_LINK_ACTION_ID}_challenge`, url: site });
    blocks.push({ type: "actions", block_id: "challenge_actions", elements: buttons });
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "An admin reviews each claim. Files can be attached on the Kudos site." }] });
  }
  return { text: clip(headline.replace(/\*/g, ""), 3000), blocks };
}

/** "X completed <challenge>" in the kudos channel (when the challenge posts completions). */
export function completionPost(input: { challenge: Pick<Challenge, "title">; person: Person }): { text: string; blocks: Block[] } {
  const line = `:white_check_mark: ${mention(input.person)} completed the *${escapeMrkdwn(input.challenge.title)}* challenge!`;
  return { text: clip(line.replace(/\*/g, ""), 3000), blocks: [section(line)] };
}
