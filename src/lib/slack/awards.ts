/**
 * Giving a spot award in Slack: "Give an award" on the App Home (shown to givers and admins only)
 * opens a Loading modal at once (a trigger lasts 3 seconds), then, after Slack is answered, the
 * form: the award (only ones with budget left; each with "N of M left this quarter"), the person
 * and why. The submit saves through kudos_give_award() (the view id is its one-time key) inside
 * the reply budget: refusals go on the field they're about; past the budget the modal closes and
 * the result arrives as a DM. A new grant is announced (card + the recipient's DM) after Slack is
 * answered. Who gives is the verified Slack user, read again on every submit.
 */
import { appTimezone } from "@/lib/config";
import { PointsRuleError } from "@/lib/data/store";
import { announceAward, giverAwards, type GiverAward } from "@/lib/awards/give";
import { awardMessageProblem, awardPointsLine, budgetLine, MAX_AWARD_MESSAGE } from "@/lib/awards/rules";
import { ensurePeople, outsider, workspaceOrUnknown } from "@/lib/people/sync";
import { clip, plainText, slackJson } from "./blockkit";
import type { Block } from "./client";
import { answerInTime, type SlackHandlerDeps } from "./handlers";
import { teammate } from "./home";
import { AWARD_MODAL_CALLBACK_ID } from "./ids";
import { escapeMrkdwn } from "./mrkdwn";

export const AWARD_BLOCK = "award";
export const RECIPIENT_BLOCK = "recipient";
export const MESSAGE_BLOCK = "award_message";

export const NO_AWARDS_TEXT = "You can't give any awards right now. Admins and the givers each award names can give them.";
export const NONE_LEFT_TEXT = "Every award you can give has used its budget for this period. It resets at the start of the next one.";
export const AWARD_OUTSIDER_TEXT = "Awards are for teammates in this workspace.";
export const AWARD_FAILED_TEXT = "Sorry, the award couldn't be given. Please try again.";
const LOADING_TEXT = ":hourglass_flowing_sand: Loading your awards…";
const TITLE = "Give an award";

const section = (text: string): Block => ({ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) } });

export function awardNotice(text: string): Block {
  return { type: "modal", title: plainText(TITLE, 24), close: plainText("Close", 24), blocks: [section(text)] };
}

/** The form. Only awards with budget left can be picked; the budget of each one is listed. */
export function awardModal(awards: readonly GiverAward[], opts: { pointsEnabled: boolean }): Block {
  const open = awards.filter((a) => a.left === null || a.left > 0).slice(0, 100);
  if (open.length === 0) return awardNotice(awards.length === 0 ? NO_AWARDS_TEXT : NONE_LEFT_TEXT);
  const option = (a: GiverAward) => ({ text: plainText(`${a.award.emoji.trim() || "🏆"} ${a.award.name}`, 75), value: a.award.id });
  const lines = awards.slice(0, 15).map((a) => {
    const points = awardPointsLine(a.award.points, opts.pointsEnabled);
    return `• *${escapeMrkdwn(a.award.name)}*: ${budgetLine(a.award, a.used, a.window)}${points ? ` · ${points} each` : ""}`;
  });
  return {
    type: "modal",
    callback_id: AWARD_MODAL_CALLBACK_ID,
    title: plainText(TITLE, 24),
    submit: plainText("Give award", 24),
    close: plainText("Cancel", 24),
    blocks: [
      section("A spot award is posted in the kudos channel, and they get a DM."),
      {
        type: "input",
        block_id: AWARD_BLOCK,
        label: plainText("Award", 2000),
        element: {
          type: "static_select",
          action_id: "value",
          placeholder: plainText("Pick an award", 150),
          options: open.map(option),
          ...(open.length === 1 ? { initial_option: option(open[0]!) } : {}),
        },
      },
      { type: "input", block_id: RECIPIENT_BLOCK, label: plainText("Who gets it", 2000), element: { type: "users_select", action_id: "value", placeholder: plainText("Pick a teammate", 150) } },
      {
        type: "input",
        block_id: MESSAGE_BLOCK,
        label: plainText("Why they're getting it", 2000),
        element: { type: "plain_text_input", action_id: "value", multiline: true, max_length: MAX_AWARD_MESSAGE, placeholder: plainText("What did they do?", 150) },
      },
      { type: "context", elements: [{ type: "mrkdwn", text: clip(`*Left this period*\n${lines.join("\n")}`, 3000) }] },
    ],
  };
}

/** "Give an award": a Loading modal now, the form (or a notice) once Slack has been answered. */
export async function openAwardModal(deps: SlackHandlerDeps, input: { slackUserId: string; triggerId: string }): Promise<void> {
  if (!input.triggerId) return;
  const viewId = await deps.slack.openView(input.triggerId, awardNotice(LOADING_TEXT));
  if (!viewId) return;
  deps.defer(async () => {
    let view: Block;
    try {
      const me = await teammate(deps, input.slackUserId);
      if (!me) view = awardNotice(AWARD_OUTSIDER_TEXT);
      else {
        const [settings, mine] = await Promise.all([deps.store.getSettings(), giverAwards(deps.store, me, new Date(), appTimezone())]);
        view = awardModal(mine.awards, { pointsEnabled: settings.pointsEnabled });
      }
    } catch (error) {
      console.error("award modal failed", error instanceof Error ? error.name : typeof error);
      view = awardNotice(AWARD_FAILED_TEXT);
    }
    await deps.slack.updateView({ viewId, view });
  });
}

type StateValue = { value?: string | null; selected_option?: { value?: string } | null; selected_user?: string | null };
export interface AwardModalView {
  id?: string;
  state?: { values?: Record<string, Record<string, StateValue>> };
}

export function readAwardModal(view: AwardModalView): { awardId: string; recipientSlackId: string; message: string } {
  const v = view.state?.values ?? {};
  return {
    awardId: v[AWARD_BLOCK]?.value?.selected_option?.value ?? "",
    recipientSlackId: v[RECIPIENT_BLOCK]?.value?.selected_user ?? "",
    message: (v[MESSAGE_BLOCK]?.value?.value ?? "").trim(),
  };
}

/** What the giver is told (the modal, or a DM when it was late). */
export function givenText(given: boolean, budgetLeft: number | null): string {
  if (!given) return "That award was already given, so nothing changed.";
  const left = budgetLeft === null ? "" : ` ${budgetLeft.toLocaleString("en-US")} left this period.`;
  return `:trophy: Given! It's posted in the kudos channel, and they'll get a DM.${left}`;
}

const errors = (block: string, text: string) => Response.json({ response_action: "errors", errors: { [block]: text } });

/** Which field a refusal from the database is about. */
function fieldFor(message: string): string {
  if (/yourself|teammates|guests|bots/i.test(message)) return RECIPIENT_BLOCK;
  if (/why they're getting it/i.test(message)) return MESSAGE_BLOCK;
  return AWARD_BLOCK;
}

type Outcome = { ok: true; given: boolean; text: string } | { ok: false; block: string; error: string } | { ok: false; notice: string };

/** The award modal's submit. */
export async function submitAwardModal(deps: SlackHandlerDeps, slackUserId: string, view: AwardModalView): Promise<Response> {
  const startedAt = Date.now();
  const answers = readAwardModal(view);
  if (!answers.awardId) return errors(AWARD_BLOCK, "Pick an award.");
  if (!answers.recipientSlackId) return errors(RECIPIENT_BLOCK, "Pick a teammate.");
  if (answers.recipientSlackId === slackUserId) return errors(RECIPIENT_BLOCK, "You can't give an award to yourself. Pick a teammate instead.");
  const messageProblem = awardMessageProblem(answers.message);
  if (messageProblem) return errors(MESSAGE_BLOCK, `${messageProblem}.`);
  if (!view.id) return slackJson({ response_action: "update", view: awardNotice(AWARD_FAILED_TEXT) });
  const requestKey = view.id;

  const work = (async (): Promise<Outcome> => {
    const people = await ensurePeople(deps, [slackUserId, answers.recipientSlackId]);
    const giver = people.get(slackUserId);
    const recipient = people.get(answers.recipientSlackId);
    const teamId = [giver, recipient].some((p) => p?.slackTeamId) ? ((await workspaceOrUnknown(deps.slack)) ?? null) : null;
    if (!giver?.id || !giver.isActive || giver.isBot || outsider(giver, teamId)) return { ok: false, notice: AWARD_OUTSIDER_TEXT };
    if (!recipient?.id) return { ok: false, block: RECIPIENT_BLOCK, error: "We couldn't find that teammate in Slack." };
    if (recipient.isBot) return { ok: false, block: RECIPIENT_BLOCK, error: "Bots can't receive awards. Pick a teammate instead." };
    if (outsider(recipient, teamId) || !recipient.isActive) return { ok: false, block: RECIPIENT_BLOCK, error: "Awards go to active teammates only (not guests or people from other organizations)." };
    try {
      const done = await deps.store.giveAward({ awardId: answers.awardId, giverId: giver.id, recipientId: recipient.id, message: answers.message, requestKey, timeZone: appTimezone() });
      if (done.given) deps.defer(() => announceAndLog(deps, done.grant));
      return { ok: true, given: done.given, text: givenText(done.given, done.budgetLeft) };
    } catch (error) {
      if (error instanceof PointsRuleError) return { ok: false, block: fieldFor(error.message), error: `${error.message.replace(/\.$/, "")}.` };
      throw error;
    }
  })();

  const dm = (text: string) => deps.slack.postMessage({ channel: slackUserId, text }).then(() => undefined);
  const answer = await answerInTime(
    deps,
    startedAt,
    work,
    async (outcome) => {
      if (outcome.ok) await dm(outcome.text);
      else await dm(`Your award wasn't given: ${"error" in outcome ? outcome.error : outcome.notice}`);
    },
    () => dm(AWARD_FAILED_TEXT),
  );
  if (!answer.inTime) return new Response(null, { status: 200 });
  const outcome = answer.result;
  if (outcome.ok) return slackJson({ response_action: "update", view: awardNotice(outcome.text) });
  if ("notice" in outcome) return slackJson({ response_action: "update", view: awardNotice(outcome.notice) });
  return errors(outcome.block, outcome.error);
}

async function announceAndLog(deps: SlackHandlerDeps, grant: Parameters<typeof announceAward>[1]) {
  const result = await announceAward(deps, grant);
  if (result.errors.length > 0) console.error("award announce errors", grant.id, result.errors);
}
