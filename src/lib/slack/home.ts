/**
 * The Slack App Home tab (views.publish on app_home_opened): Give Kudos, Give Kudos to All, the
 * points left to give (and when they reset), the points earned with Redeem Reward, helpful links
 * and Help; for admins also Add Custom Kudos and a line with what waits for them. Members never see
 * admin buttons or links. Numbers come from the same helpers as /kudos balance and the site
 * (pointsSnapshot(), givingFor()), so they agree.
 *
 * "Give Kudos to All" is a shout-out to the whole team: a form with a message, posted in the kudos
 * channel. No points and no recipients, so it isn't a kudos in anyone's history or totals.
 */
import { appLink, appTimezone } from "@/lib/config";
import type { Person } from "@/lib/domain/types";
import type { AllowanceSummary } from "@/lib/points/math";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
import { pointsPhrase } from "@/lib/points/math";
import { pointsSnapshot } from "@/lib/points/service";
import { isQueuePrize } from "@/lib/premium/queue";
import { ensurePeople, outsider, workspaceOrUnknown } from "@/lib/people/sync";
import { isKudosAdminPerson } from "@/lib/kudos/give";
import { MAX_MESSAGE_LENGTH } from "@/lib/kudos/templates";
import { formatCalendarDate } from "@/lib/time/zoned";
import { clip, plainText, slackJson } from "./blockkit";
import type { Block } from "./client";
import type { SlackHandlerDeps } from "./handlers";
import { CELEBRATION_ANNIVERSARY_ACTION_ID, CELEBRATION_BIRTHDAY_ACTION_ID, CHALLENGE_CLAIM_ACTION_ID, GIVE_ALL_ACTION_ID, GIVE_ALL_CALLBACK_ID, GIVE_AWARD_ACTION_ID, GIVE_KUDOS_ACTION_ID, HELP_SUBCOMMAND, HOME_HELP_ACTION_ID, HOME_LINK_ACTION_ID, SURVEY_START_ACTION_ID } from "./ids";
import { homeChallenges } from "./challenges";
import { giverAwards } from "@/lib/awards/give";
import { memberSurveys } from "@/lib/surveys/member";
import { zonedDate as zonedDay } from "@/lib/time/zoned";
import { escapeMrkdwn, mention, quote } from "./mrkdwn";

export interface HomeData {
  /** A teammate (not a guest or someone from another organization). */
  member: boolean;
  pointsEnabled: boolean;
  /** Their giving window (null: giving is off for them). */
  allowance: AllowanceSummary | null;
  /** Points they can spend. */
  available: number;
  isAdmin: boolean;
  /** Admins: requests waiting for approval, and gifts to order (requests + direct gifts). */
  waiting?: { approvals: number; toOrder: number };
  /** Surveys they were asked to answer and haven't (at most 5); missing or null while surveys are off. */
  surveys?: { roundId: string; title: string; closesAt: Date }[] | null;
  /** They can give at least one spot award (a delegated giver, or an admin): "Give an award". */
  canGiveAwards?: boolean;
  /** Live challenges they can claim now (at most 5); missing, null or empty: no Challenges section. */
  challenges?: { id: string; title: string; line: string }[] | null;
  /** Their celebration switches and whether a birthday is on file (missing or null: no Celebrations section). */
  celebrations?: { hasBirthday: boolean; birthdayPost: boolean; anniversaryPost: boolean } | null;
}

export const HOME_OUTSIDER_TEXT = "Kudos is for teammates in this workspace, so there's nothing here for guests or other organizations.";

const section = (text: string, accessory?: Block): Block => ({ type: "section", text: { type: "mrkdwn", text: clip(text, 3000) }, ...(accessory ? { accessory } : {}) });

/** A button that opens a page on the site (omitted when the site URL isn't set). */
function linkButton(text: string, path: string, style?: "primary"): Block | null {
  const url = appLink(path);
  return url ? { type: "button", text: plainText(text), url, action_id: `${HOME_LINK_ACTION_ID}_${path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home"}`, ...(style ? { style } : {}) } : null;
}

function link(path: string, label: string): string {
  const url = appLink(path);
  return url ? `<${url}|${label}>` : label;
}

/** "45 of 100 points left to give this month (resets on Dec 1)" / unlimited / null when giving is off. */
export function givingLine(allowance: AllowanceSummary | null): string | null {
  if (!allowance) return null;
  if (allowance.unlimited) return `*${UNLIMITED_GIVING_TEXT}*`;
  const reset = allowance.resetsOn ? `resets on ${formatCalendarDate(allowance.resetsOn)}` : "an admin resets it";
  return `*${allowance.remaining.toLocaleString("en-US")} of ${allowance.allowance.toLocaleString("en-US")}* points left to give ${periodPhrase(allowance.period)} (${reset})`;
}

/** The home view for one person. Pure. */
export function homeView(data: HomeData): Block {
  if (!data.member) return { type: "home", blocks: [section(HOME_OUTSIDER_TEXT)] };
  const blocks: Block[] = [
    { type: "header", text: plainText("Kudos", 150) },
    section("Thank a teammate for something they did, or give the whole team a shout-out."),
  ];
  const actions: Block[] = [
    { type: "button", text: plainText("Give Kudos"), action_id: GIVE_KUDOS_ACTION_ID, style: "primary" },
    { type: "button", text: plainText("Give Kudos to All"), action_id: GIVE_ALL_ACTION_ID },
  ];
  if (data.canGiveAwards) actions.push({ type: "button", text: plainText("Give an award"), action_id: GIVE_AWARD_ACTION_ID });
  if (data.isAdmin) {
    const add = linkButton("Add Custom Kudos", "/admin/recognition/kudos-types/new");
    if (add) actions.push(add);
  }
  blocks.push({ type: "actions", block_id: "home_give", elements: actions });

  if (data.pointsEnabled) {
    blocks.push({ type: "divider" });
    const lines = ["*Your points* :gem:"];
    const giving = givingLine(data.allowance);
    if (giving) lines.push(`• ${giving}`);
    lines.push(`• *${pointsPhrase(data.available)}* earned to spend`);
    blocks.push(section(lines.join("\n"), linkButton("Redeem Reward", "/rewards", "primary") ?? undefined));
  }

  if (data.surveys) {
    blocks.push({ type: "divider" });
    if (data.surveys.length === 0) {
      blocks.push(section("*Surveys* :memo:  Nothing to answer right now. New ones arrive in your DMs."));
    } else {
      blocks.push(section("*Surveys to answer* :memo:"));
      data.surveys.forEach((s, i) => {
        const until = formatCalendarDate(zonedDay(new Date(s.closesAt.getTime() - 1), appTimezone()));
        blocks.push({
          type: "section",
          block_id: `home_survey_${i}`,
          text: { type: "mrkdwn", text: clip(`*${escapeMrkdwn(s.title)}*\nOpen until ${until}`, 3000) },
          accessory: { type: "button", text: plainText("Start survey"), action_id: SURVEY_START_ACTION_ID, value: s.roundId },
        });
      });
    }
  }

  if (data.challenges && data.challenges.length > 0) {
    blocks.push({ type: "divider" });
    blocks.push(section(`*Challenges* :dart:  ${link("/challenges", "See them all")}`));
    data.challenges.forEach((c, i) => {
      blocks.push({
        type: "section",
        block_id: `home_challenge_${i}`,
        text: { type: "mrkdwn", text: clip(`*${escapeMrkdwn(c.title)}*\n${c.line}`, 3000) },
        accessory: { type: "button", text: plainText("Submit a claim"), action_id: CHALLENGE_CLAIM_ACTION_ID, value: c.id },
      });
    });
  }

  if (data.celebrations) {
    const c = data.celebrations;
    blocks.push({ type: "divider" });
    const lines = [
      "*Celebrations* :birthday:",
      `• Birthday post: *${c.birthdayPost ? "on" : "off"}*${c.hasBirthday ? "" : " (add your birthday on the site first)"}`,
      `• Work anniversary post: *${c.anniversaryPost ? "on" : "off"}*`,
    ];
    blocks.push(section(lines.join("\n"), linkButton(c.hasBirthday ? "Change my birthday" : "Add my birthday", "/me/celebrations") ?? undefined));
    blocks.push({
      type: "actions",
      block_id: "home_celebrations",
      elements: [
        { type: "button", text: plainText(c.birthdayPost ? "Don't post my birthday" : "Post my birthday"), action_id: CELEBRATION_BIRTHDAY_ACTION_ID, value: c.birthdayPost ? "off" : "on" },
        { type: "button", text: plainText(c.anniversaryPost ? "Don't post my work anniversary" : "Post my work anniversary"), action_id: CELEBRATION_ANNIVERSARY_ACTION_ID, value: c.anniversaryPost ? "off" : "on" },
      ],
    });
  }

  blocks.push({ type: "divider" });
  const links = [link("/", "Your Kudos page"), ...(data.pointsEnabled ? [link("/rewards/history", "Your rewards and requests")] : []), link("/feedback", "Feedback")];
  blocks.push(section(`*Helpful links*\n${links.join(" · ")}`, { type: "button", text: plainText("Help"), action_id: HOME_HELP_ACTION_ID }));
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `Type \`${HELP_SUBCOMMAND}\` in any channel for everything you can do.` }] });

  if (data.isAdmin && data.waiting) {
    blocks.push({ type: "divider" });
    const { approvals, toOrder } = data.waiting;
    const line = `*Admin* :gear:  ${approvals.toLocaleString("en-US")} ${approvals === 1 ? "request" : "requests"} waiting for approval · ${toOrder.toLocaleString("en-US")} ${toOrder === 1 ? "gift" : "gifts"} to order`;
    blocks.push(section(line, linkButton("Open admin", "/admin") ?? undefined));
  }
  return { type: "home", blocks };
}

/** The teammate behind a Slack user, or null for guests, other organizations, bots and people who left. */
export async function teammate(deps: SlackHandlerDeps, slackUserId: string): Promise<Person | null> {
  const me = (await ensurePeople(deps, [slackUserId])).get(slackUserId);
  if (!me?.id || me.isGuest || !me.isActive || me.isBot) return null;
  const teamId = me.slackTeamId ? await workspaceOrUnknown(deps.slack) : null;
  return outsider(me, teamId ?? null) ? null : me;
}

/** What the home view shows for this Slack user, from the store (service role, after Slack's signature). */
export async function homeData(deps: SlackHandlerDeps, slackUserId: string, now: Date = new Date()): Promise<HomeData> {
  const none: HomeData = { member: false, pointsEnabled: false, allowance: null, available: 0, isAdmin: false };
  const me = await teammate(deps, slackUserId);
  if (!me) return none;
  const settings = await deps.store.getSettings();
  const [snapshot, isAdmin] = await Promise.all([
    settings.pointsEnabled ? pointsSnapshot(deps.store, me.id, now, appTimezone(), settings) : Promise.resolve(null),
    isKudosAdminPerson(deps.store, me),
  ]);
  const data: HomeData = {
    member: true,
    pointsEnabled: settings.pointsEnabled,
    allowance: snapshot?.allowance ?? null,
    available: snapshot?.balance.available ?? 0,
    isAdmin,
    // Surveys off: no survey line at all. A failed read only costs the line.
    surveys: settings.surveysEnabled ? await memberSurveys(deps.store, me.id, now).then((s) => s.open.slice(0, 5).map(({ roundId, title, closesAt }) => ({ roundId, title, closesAt })), () => null) : null,
    // Only for someone who can give an award now (a failed read only costs the button).
    canGiveAwards: await giverAwards(deps.store, me, now, appTimezone()).then((g) => g.awards.length > 0, () => false),
    // Live challenges open to them now (a failed read only costs the section).
    challenges: await homeChallenges(deps, me.id, now).catch(() => null),
    // Their own switches, while celebrations are on (a failed read only costs the section).
    celebrations: settings.celebrationsEnabled ? await homeCelebrations(deps, me.id).catch(() => null) : null,
  };
  if (isAdmin) {
    const [requested, approved, prizes, gifts] = await Promise.all([
      deps.store.listRedemptions({ statuses: ["requested"] }),
      deps.store.listRedemptions({ statuses: ["approved"] }),
      deps.store.listPrizes({ includeHidden: true }),
      deps.store.listDirectGifts({ statuses: ["to_order"] }).catch(() => []),
    ]);
    const types = new Map(prizes.map((p) => [p.id, p.type]));
    data.waiting = { approvals: requested.length, toOrder: approved.filter((r) => isQueuePrize(types.get(r.prizeId))).length + gifts.length };
  }
  return data;
}

/** The Celebrations section's data: their switches and whether a birthday is on file (never the date). */
async function homeCelebrations(deps: SlackHandlerDeps, personId: string): Promise<NonNullable<HomeData["celebrations"]>> {
  const [dates, prefs] = await Promise.all([deps.store.listCelebrations({ personId }), deps.store.getCelebrationPrefs(personId)]);
  return { hasBirthday: dates.some((d) => d.kind === "birthday"), birthdayPost: prefs.birthdayPost, anniversaryPost: prefs.anniversaryPost };
}

/**
 * The Celebrations switches on the home tab (acked at once; this runs after the response): only
 * for the teammate who clicked (matched from Slack's signed user id), then their home is redrawn.
 * Guests, other organizations, bots and people who left change nothing.
 */
export async function toggleCelebrationPost(deps: SlackHandlerDeps, slackUserId: string, actionId: string, value: string | undefined): Promise<void> {
  if (value !== "on" && value !== "off") return;
  if (actionId !== CELEBRATION_BIRTHDAY_ACTION_ID && actionId !== CELEBRATION_ANNIVERSARY_ACTION_ID) return;
  const me = await teammate(deps, slackUserId);
  if (!me) return;
  const on = value === "on";
  await deps.store.setCelebrationPrefsFor(me.id, actionId === CELEBRATION_BIRTHDAY_ACTION_ID ? { birthdayPost: on } : { anniversaryPost: on });
  await publishHome(deps, slackUserId);
}

/** app_home_opened: publish their home (Slack shows the last one until this lands). */
export async function publishHome(deps: SlackHandlerDeps, slackUserId: string): Promise<void> {
  await deps.slack.publishHome(slackUserId, homeView(await homeData(deps, slackUserId)));
}

// ---------------------------------------------------------------------------
// Give Kudos to All (a shout-out to the whole team)
// ---------------------------------------------------------------------------

const MESSAGE_BLOCK = "shoutout_message";

export function giveAllModal(): Block {
  return {
    type: "modal",
    callback_id: GIVE_ALL_CALLBACK_ID,
    title: plainText("Kudos to everyone", 24),
    submit: plainText("Post it"),
    close: plainText("Cancel"),
    blocks: [
      section("A shout-out to the whole team, posted in the kudos channel. No points; everyone sees it."),
      {
        type: "input",
        block_id: MESSAGE_BLOCK,
        label: plainText("Your message", 2000),
        element: { type: "plain_text_input", action_id: "value", multiline: true, max_length: MAX_MESSAGE_LENGTH, placeholder: plainText("What did the team pull off together?", 150) },
      },
    ],
  };
}

export const SHOUTOUT_POSTED_TEXT = "Posted. Thanks for cheering the team on!";
export const SHOUTOUT_FAILED_TEXT = "Slack didn't take the post. Try again in a moment.";

function notice(text: string): Block {
  return { type: "modal", title: plainText("Kudos to everyone", 24), close: plainText("Close"), blocks: [section(text)] };
}

/** The shout-out's submit: a teammate's message, posted once per form (its view id), in the kudos channel. */
export async function submitGiveAll(
  deps: SlackHandlerDeps,
  slackUserId: string,
  view: { id?: string; state?: { values?: Record<string, Record<string, { value?: string | null }>> } },
): Promise<Response> {
  const message = (view.state?.values?.[MESSAGE_BLOCK]?.value?.value ?? "").trim();
  if (!message) return Response.json({ response_action: "errors", errors: { [MESSAGE_BLOCK]: "Add a short message for the team." } });
  const me = await teammate(deps, slackUserId);
  if (!me) return slackJson({ response_action: "update", view: notice(HOME_OUTSIDER_TEXT) });
  const settings = await deps.store.getSettings();
  if (!settings.kudosChannelId) return slackJson({ response_action: "update", view: notice("Kudos isn't connected to a channel yet. Ask an admin to choose one in Kudos admin → Settings.") });
  // Once per form: a resubmit keeps the same view id. A failed post gives the claim back, so trying
  // again posts it (and "Posted" is only ever said after a post went through).
  const claim = view.id ? `shoutout:${view.id}` : null;
  if (claim && !(await deps.store.claimSlackEvent(claim))) return slackJson({ response_action: "update", view: notice(SHOUTOUT_POSTED_TEXT) });
  const headline = `:loudspeaker: ${mention(me)} gave kudos to the whole team`;
  try {
    await deps.slack.postMessage({
      channel: settings.kudosChannelId,
      text: headline,
      blocks: [
        section(`*${headline}*`),
        section(quote(escapeMrkdwn(message))),
        { type: "context", elements: [{ type: "mrkdwn", text: "Recognize someone with `/kudos`" }] },
      ],
    });
  } catch (error) {
    console.error("shout-out post failed", error instanceof Error ? error.message : typeof error);
    if (claim) await deps.store.releaseSlackEvent(claim);
    return Response.json({ response_action: "errors", errors: { [MESSAGE_BLOCK]: SHOUTOUT_FAILED_TEXT } });
  }
  return slackJson({ response_action: "update", view: notice(SHOUTOUT_POSTED_TEXT) });
}
