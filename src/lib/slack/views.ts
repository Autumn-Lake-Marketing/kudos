import type { AllowancePeriod, GifProviderName, KudosGif, KudosSource, KudosType } from "@/lib/domain/types";
import { isAllowedGifUrl } from "@/lib/gifs/hosts";
import type { GifCandidate, GifEnv, GifServiceName } from "@/lib/gifs/types";
import { MAX_MESSAGE_LENGTH, applyTemplate, capText } from "@/lib/kudos/templates";
import { nextMessageIndex, typeMessages, typeOptionLabel } from "@/lib/kudos/types";
import { centsForPoints, moneyText, rateRuleText } from "@/lib/points/amounts";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
import { isPresetAmount, MAX_POINTS_PER_PERSON, parseTypedPoints } from "@/lib/points/math";
import { formatCalendarDate, type CalendarDate } from "@/lib/time/zoned";
import type { Block } from "./client";
import { KUDOS_MODAL_CALLBACK_ID } from "./ids";

export const MAX_RECIPIENTS = 10;
export { MAX_MESSAGE_LENGTH };

/** Slack's limit for a button's (or an option's) text. */
export const MAX_BUTTON_TEXT = 75;

/** The points picker (presets), a super admin's typed amount under it, and the gift card line. */
export const POINTS_BLOCK_ID = "points";
export const CUSTOM_POINTS_BLOCK_ID = "points_custom";
export const POINTS_VALUE_BLOCK_ID = "points_value";
export const RECIPIENTS_BLOCK_ID = "recipients";
export const CUSTOM_POINTS_LABEL = "Or type any amount";

/** The old template buttons' block (forms opened before this change may still send a click: ignored). */
export const OLD_TEMPLATES_BLOCK_ID = "templates";

/** State carried through the modal (Slack limits private_metadata to 3000 chars). Ids only, never text. */
export interface KudosModalMetadata {
  source: Extract<KudosSource, "modal" | "message_shortcut">;
  /** Message being recognized (message shortcut). */
  contextChannelId?: string;
  contextMessageTs?: string;
  /** Forms opened before kudos types: the template clicked last (read only, never written). */
  templateId?: string;
  /** The type whose message went in the box last (its text is looked up again, never carried)… */
  typeId?: string;
  /** …and which of its messages (Another wording moves on from here). */
  msgIx?: number;
  /**
   * How many times a type's message replaced the box. Slack only puts new text in an input with a
   * new block_id, so the box is `message` at first, then `message_1`, `message_2`, …
   */
  rev?: number;
  /** The GIFs shown now (at most 3, compact): the choice on submit is read from here, never from a URL the form sends. */
  g?: CompactGif[];
  /** How many times the GIFs were loaded: the GIF choice is `gif_choice_<gr>` (a fresh block, so a reload clears the choice). */
  gr?: number;
  /** Where Shuffle goes next (absent: no Shuffle). */
  gn?: number;
  /** The GIF service the GIFs came from (attribution), when they did. */
  gs?: GifServiceName;
  /** The giver's last GIF search (a GIF service only), so Shuffle shows more of the same. */
  gq?: string;
}

/** A GIF candidate in private_metadata: provider (c / k / g), id, url, preview url, alt. */
export interface CompactGif {
  p: "c" | "k" | "g";
  i?: string;
  u: string;
  v?: string;
  a?: string;
}

const PROVIDER_CODES: Readonly<Record<GifProviderName, CompactGif["p"]>> = { curated: "c", klipy: "k", giphy: "g" };
const PROVIDER_NAMES: Readonly<Record<CompactGif["p"], GifProviderName>> = { c: "curated", k: "klipy", g: "giphy" };

export function compactGif(c: GifCandidate): CompactGif {
  const out: CompactGif = { p: PROVIDER_CODES[c.provider], u: c.url };
  if (c.id) out.i = c.id.slice(0, 200);
  if (c.previewUrl) out.v = c.previewUrl;
  if (c.alt) out.a = c.alt.slice(0, 200);
  return out;
}

/** Slack's private_metadata limit (with room to spare). */
export const MAX_METADATA = 3000;

/**
 * The metadata as JSON, always under Slack's 3,000 characters: GIF previews go first, then long
 * alt text is cut, then GIFs from the end (they're only offered when they fit).
 */
export function metadataJson(metadata: KudosModalMetadata): string {
  const limit = MAX_METADATA - 100;
  let json = JSON.stringify(metadata);
  if (json.length <= limit || !metadata.g?.length) return json;
  let gifs = metadata.g.map(({ v: _preview, ...g }) => g);
  json = JSON.stringify({ ...metadata, g: gifs });
  if (json.length > limit) {
    gifs = gifs.map((g) => (g.a && g.a.length > 40 ? { ...g, a: capText(g.a, 40) } : g));
    json = JSON.stringify({ ...metadata, g: gifs });
  }
  while (json.length > limit && gifs.length > 0) {
    gifs = gifs.slice(0, -1);
    json = JSON.stringify({ ...metadata, g: gifs.length ? gifs : undefined });
  }
  return json;
}

export interface KudosModalInitial {
  recipientSlackIds?: string[];
  message?: string;
  /** Points for each person (a preset; for a super admin, any other amount goes in the typed field). */
  points?: number;
  /** What a super admin typed in "Or type any amount" (kept as typed through a redraw). */
  typedPoints?: string;
  /** The kudos types this giver may pick (none: no Kudos type dropdown). */
  types?: ModalType[];
  /** The type picked (kept through a redraw). */
  typeId?: string | null;
  /**
   * The GIF section's controls (null or left out: no GIF section, e.g. GIFs are off). The GIFs
   * themselves are in the metadata (`g`).
   */
  gifs?: GifControls | null;
}

/** What the GIF section offers besides the GIFs: search only with a GIF service on and keyed. */
export interface GifControls {
  /** A GIF service is on (the search box, its placeholder and attribution). */
  service: GifServiceName | null;
  /** "Find GIFs for my message" (a service is on and Match my message is on). */
  findForMessage: boolean;
}

/** A kudos type the giver may pick in the form (the server checks again when it's sent). */
export interface ModalType {
  id: string;
  title: string;
  emoji: string;
  /** How many prewritten messages it has (2 or more: an Another wording button). */
  messageCount: number;
}

/** A type as the form offers it. */
export function modalType(type: KudosType): ModalType {
  return { id: type.id, title: type.title, emoji: type.emoji, messageCount: typeMessages(type).length };
}

/** The form's Kudos type dropdown (block `card_type`, kept from the card picker; "No type" = write my own). */
export const CARD_TYPE_BLOCK_ID = "card_type";
export const NO_CARD_VALUE = "none";
export const NO_TYPE_LABEL = "✍️ No type (write my own)";
export const TYPE_HINT = "Picks the card and a ready-to-send message. You can edit it.";
const MAX_TYPE_OPTIONS = 99;

/** "Another wording" (an actions block under the message box, for a type with two or more messages). */
export const TYPE_WORDING_BLOCK_ID = "type_wording";
export const ANOTHER_WORDING_ACTION_ID = "another_wording";

function typeBlock(types: ModalType[], chosen: string | null | undefined): Block[] {
  if (types.length === 0) return [];
  const none = { text: plain(NO_TYPE_LABEL), value: NO_CARD_VALUE };
  const options = [none, ...types.slice(0, MAX_TYPE_OPTIONS).map((t) => ({ text: plain(typeOptionLabel(t)), value: t.id }))];
  const initial = options.find((o) => o.value === chosen) ?? none;
  return [
    {
      type: "input",
      block_id: CARD_TYPE_BLOCK_ID,
      optional: true,
      // Picking one redraws the form with its message and card (views.update after the ack).
      dispatch_action: true,
      label: plain("Kudos type"),
      hint: plain(TYPE_HINT),
      element: { type: "static_select", action_id: "value", options, initial_option: initial },
    },
  ];
}

function wordingBlock(types: ModalType[], chosen: string | null | undefined): Block[] {
  const type = chosen ? types.find((t) => t.id === chosen) : undefined;
  if (!type || type.messageCount < 2) return [];
  return [
    {
      type: "actions",
      block_id: TYPE_WORDING_BLOCK_ID,
      elements: [{ type: "button", action_id: ANOTHER_WORDING_ACTION_ID, text: plain("Another wording"), value: type.id }],
    },
  ];
}

/** The message box's block_id for a revision (0 keeps the original `message`, so open forms still submit). */
export function messageBlockId(rev = 0): string {
  return rev > 0 ? `message_${rev}` : "message";
}

/** The giver's points for the picker; null/omitted when points are off (no picker). */
export interface ModalPoints {
  options: number[];
  /** A super admin: every option, and "Unlimited points to give" instead of what's left. */
  unlimited?: boolean;
  remaining: number;
  allowance: number;
  /** Null: the allowance only resets when an admin resets it. */
  resetsOn: CalendarDate | null;
  /** Monthly if left out. */
  period?: AllowancePeriod;
  /**
   * The point value (settings.dollarsPerPoint), for a super admin's gift card line and dollar
   * labels; 0 or left out = no point value set, so no dollars are shown.
   */
  dollarsPerPoint?: number;
}

/** A point value is set, so dollars can be shown. */
function hasPointValue(dollarsPerPoint: number | undefined): boolean {
  return centsForPoints(1, dollarsPerPoint ?? 0) !== null;
}

/** "+50 points", or with a point value "+50 points ($5.00)" (well within Slack's 75 characters). */
function pointsOption(n: number, dollarsPerPoint = 0) {
  if (n === 0) return { text: plain("No points"), value: "0" };
  const cents = dollarsPerPoint > 0 ? centsForPoints(n, dollarsPerPoint) : null;
  return { text: plain(`+${n} points${cents === null ? "" : ` (${moneyText(cents)})`}`), value: String(n) };
}

const pointsWord = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "point" : "points"}`;

/**
 * What the chosen amount is worth in gift cards, for a super admin's form: "50 points = $5.00 in
 * gift cards (10 points = $1)." with nobody picked, "1 person × 50 points = 50 points = …" or
 * "3 people × 50 points = 150 points = $15.00 in gift cards (10 points = $1)." Nothing chosen: just
 * the rate ("10 points = $1 in gift cards."; rateRuleText()). No point value:
 * null (no line). Cents are whole and rounded down, as maxClaim() rounds.
 */
export function giftCardValueText(perPerson: number | null, people: number, dollarsPerPoint: number): string | null {
  if (!hasPointValue(dollarsPerPoint)) return null;
  const rate = rateRuleText(dollarsPerPoint)!;
  if (!perPerson || perPerson <= 0) return `${rate} in gift cards.`;
  const count = Math.max(0, people);
  const total = perPerson * Math.max(1, count);
  const amount = `${pointsWord(total)} = ${moneyText(centsForPoints(total, dollarsPerPoint)!)} in gift cards (${rate}).`;
  // Nobody picked yet: just the amount. Otherwise the people too (one included), so a line that is
  // one change behind (a redraw lost to hash_conflict) says who it was worked out for.
  return count > 0 ? `${count} ${count === 1 ? "person" : "people"} × ${pointsWord(perPerson)} = ${amount}` : amount;
}

/**
 * Only amounts they can still afford for one person (every amount for a super admin); the total
 * is checked again on submit.
 */
function pointsBlock(points: ModalPoints, initial: number | undefined, live: boolean): Block {
  const affordable = points.options.filter((n) => n === 0 || points.unlimited || n <= points.remaining);
  // Dollar labels only for a super admin (Avi's note); members and admins see "+50 points".
  const rate = points.unlimited && hasPointValue(points.dollarsPerPoint) ? points.dollarsPerPoint! : 0;
  const option = (n: number) => pointsOption(n, rate);
  const options = (affordable.includes(0) ? affordable : [0, ...affordable]).map(option);
  const reset = points.resetsOn ? formatCalendarDate(points.resetsOn) : null;
  const when = periodPhrase(points.period ?? "monthly");
  const select: Record<string, unknown> = {
    type: "static_select",
    action_id: "value",
    placeholder: plain("No points"),
    options,
    initial_option: option(initial !== undefined && affordable.includes(initial) ? initial : 0),
  };
  return {
    type: "input",
    block_id: POINTS_BLOCK_ID,
    optional: true,
    // A super admin's choice redraws the gift card line (views.update).
    ...(live ? { dispatch_action: true } : {}),
    label: plain("Points for each person"),
    hint: plain(
      points.unlimited
        ? `${UNLIMITED_GIVING_TEXT}.`
        : points.remaining > 0
        ? `You have ${points.remaining} of ${points.allowance} points left to give ${when}. ${reset ? `Your allowance resets on ${reset}.` : "An admin resets your allowance."}`
        : `You've given all ${points.allowance} of your points ${when}. ${reset ? `They reset on ${reset}` : "An admin resets them"}; kudos without points still work.`,
    ),
    element: select,
  };
}

/**
 * A super admin's "Or type any amount" (whole numbers from 1; the limit is checked on submit with
 * an inline error naming it). Enter redraws the gift card line; a redraw while typing would take
 * the cursor out of the box, so it isn't sent on each character.
 */
function customPointsBlock(typed: string | undefined, live: boolean): Block {
  const element: Record<string, unknown> = {
    type: "number_input",
    action_id: "value",
    is_decimal_allowed: false,
    min_value: "1",
    placeholder: plain("Any whole number"),
  };
  // Only a valid amount goes back in as the box's value (Slack keeps whatever is in it anyway).
  const valid = parseTypedPoints(typed);
  if (valid.ok && valid.amount !== null) element.initial_value = String(valid.amount);
  if (live) element.dispatch_action_config = { trigger_actions_on: ["on_enter_pressed"] };
  const limit = `Up to ${MAX_POINTS_PER_PERSON.toLocaleString("en-US")} for each person. If you fill in both, this one counts.`;
  return {
    type: "input",
    block_id: CUSTOM_POINTS_BLOCK_ID,
    optional: true,
    ...(live ? { dispatch_action: true } : {}),
    label: plain(CUSTOM_POINTS_LABEL),
    hint: plain(live ? `${limit} Press Enter to see what it's worth.` : limit),
    element,
  };
}

/**
 * The amount for each person the form shows: a valid typed amount wins over the preset; a typed
 * amount that isn't valid shows no amount (just the rate). 0 = none.
 */
function shownAmount(preset: number | undefined, typed: string | undefined): number {
  const parsed = parseTypedPoints(typed);
  if (!parsed.ok) return 0;
  return parsed.amount ?? (preset && preset > 0 ? preset : 0);
}

/** The points section: the picker; for a super admin also the typed amount and the gift card line. */
function pointsBlocks(points: ModalPoints, initial: KudosModalInitial): Block[] {
  if (!points.unlimited) return [pointsBlock(points, initial.points, false)];
  // A preset goes in the picker; any other amount (e.g. `/kudos @a +37` with no message) is typed.
  let { points: preset, typedPoints: typed } = initial;
  if (typed === undefined && preset !== undefined && preset > 0 && !isPresetAmount(preset, points.options)) {
    typed = String(preset);
    preset = 0;
  }
  const people = Math.min(initial.recipientSlackIds?.length ?? 0, MAX_RECIPIENTS);
  const line = giftCardValueText(shownAmount(preset, typed), people, points.dollarsPerPoint ?? 0);
  // Live redraws only when there is a line to keep current (no point value: no line).
  const live = line !== null;
  const blocks: Block[] = [pointsBlock(points, preset, live), customPointsBlock(typed, live)];
  if (line) blocks.push({ type: "context", block_id: POINTS_VALUE_BLOCK_ID, elements: [{ type: "plain_text", text: line, emoji: true }] });
  return blocks;
}

/** A super admin's form redraws its gift card line when the people change too ("3 people × …"). */
function liveRecipients(points: ModalPoints | null): boolean {
  return Boolean(points?.unlimited && hasPointValue(points.dollarsPerPoint));
}

function plain(text: string) {
  return { type: "plain_text", text, emoji: true };
}

/** The GIF section's blocks and ids. */
export const GIF_CHOICE_PREFIX = "gif_choice";
export const GIF_ACTIONS_BLOCK_ID = "gif_actions";
export const GIF_SHUFFLE_ACTION_ID = "gif_shuffle";
export const GIF_FIND_ACTION_ID = "gif_find";
export const GIF_SEARCH_BLOCK_ID = "gif_search";
export const NO_GIF_VALUE = "none";
const SERVICE_LABELS: Readonly<Record<GifServiceName, string>> = { klipy: "KLIPY", giphy: "GIPHY" };

export function gifChoiceBlockId(rev = 0): string {
  return `${GIF_CHOICE_PREFIX}_${rev}`;
}

/**
 * The GIF section (only with a type picked): up to three GIFs as pictures "GIF 1/2/3", one radio
 * choice (GIF 1–3 or No GIF, No GIF picked first; a fresh block each time the GIFs change, so an
 * old choice never carries over), Shuffle when the type has more, and only with a GIF service on
 * the search box ("Search KLIPY"), "Find GIFs for my message" and the "Powered by" line. Nothing
 * here redraws while typing.
 */
function gifBlocks(metadata: KudosModalMetadata, controls: GifControls | null | undefined, typeId: string | null | undefined): Block[] {
  if (!controls || !typeId) return [];
  const gifs = metadata.g ?? [];
  if (gifs.length === 0 && !controls.service) return [];
  const blocks: Block[] = [];
  gifs.forEach((g, i) => {
    blocks.push({
      type: "image",
      image_url: g.v ?? g.u,
      alt_text: clipAlt(g.a || "GIF"),
      title: plain(`GIF ${i + 1}`),
    });
  });
  if (gifs.length > 0) {
    const none = { text: plain("No GIF"), value: NO_GIF_VALUE };
    blocks.push({
      type: "input",
      block_id: gifChoiceBlockId(metadata.gr),
      optional: true,
      label: plain("GIF"),
      element: {
        type: "radio_buttons",
        action_id: "value",
        options: [...gifs.map((_, i) => ({ text: plain(`GIF ${i + 1}`), value: String(i) })), none],
        initial_option: none,
      },
    });
  }
  const buttons: Record<string, unknown>[] = [];
  if (metadata.gn !== undefined && gifs.length > 0) buttons.push({ type: "button", action_id: GIF_SHUFFLE_ACTION_ID, text: plain("Shuffle") });
  if (controls.service && controls.findForMessage) buttons.push({ type: "button", action_id: GIF_FIND_ACTION_ID, text: plain("Find GIFs for my message") });
  if (buttons.length > 0) blocks.push({ type: "actions", block_id: GIF_ACTIONS_BLOCK_ID, elements: buttons });
  if (controls.service) {
    const label = SERVICE_LABELS[controls.service];
    blocks.push({
      type: "input",
      block_id: GIF_SEARCH_BLOCK_ID,
      optional: true,
      // Enter searches (never each keystroke: a redraw would take the cursor out of the box).
      dispatch_action: true,
      label: plain("Search GIFs"),
      element: { type: "plain_text_input", action_id: "value", max_length: 100, placeholder: plain(`Search ${label}`), dispatch_action_config: { trigger_actions_on: ["on_enter_pressed"] } },
    });
    blocks.push({ type: "context", elements: [{ type: "plain_text", text: `Powered by ${label}`, emoji: true }] });
  }
  return blocks;
}

const clipAlt = (text: string) => capText(text, 2000);

export function kudosModal(
  metadata: KudosModalMetadata,
  initial: KudosModalInitial = {},
  points: ModalPoints | null = null,
): Block {
  const recipients: Record<string, unknown> = {
    type: "multi_users_select",
    action_id: "value",
    placeholder: plain("Pick one or more teammates"),
    max_selected_items: MAX_RECIPIENTS,
  };
  if (initial.recipientSlackIds?.length) recipients.initial_users = initial.recipientSlackIds.slice(0, MAX_RECIPIENTS);

  const message: Record<string, unknown> = {
    type: "plain_text_input",
    action_id: "value",
    multiline: true,
    max_length: MAX_MESSAGE_LENGTH,
    placeholder: plain("What did they do, and what difference did it make?"),
  };
  if (initial.message) message.initial_value = capText(initial.message);

  const blocks: Block[] = [
    {
      type: "input",
      block_id: RECIPIENTS_BLOCK_ID,
      ...(liveRecipients(points) ? { dispatch_action: true } : {}),
      label: plain("Who are you recognizing?"),
      element: recipients,
    },
    ...typeBlock(initial.types ?? [], initial.typeId),
    { type: "input", block_id: messageBlockId(metadata.rev), label: plain("Your message"), element: message },
    ...wordingBlock(initial.types ?? [], initial.typeId),
    ...gifBlocks(metadata, initial.gifs, initial.typeId),
  ];
  if (points) blocks.push(...pointsBlocks(points, initial));
  if (metadata.source === "message_shortcut") {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "We'll link the message you're recognizing them for." }] });
  }

  return {
    type: "modal",
    callback_id: KUDOS_MODAL_CALLBACK_ID,
    title: plain("Give kudos"),
    submit: plain("Send kudos"),
    close: plain("Cancel"),
    private_metadata: metadataJson(metadata),
    blocks,
  };
}

type StateAnswer = { selected_users?: string[]; selected_option?: { value?: string } | null; value?: string | null };

/** The parts of a modal Slack sends back (view_submission and block_actions). */
export interface KudosModalView {
  id?: string;
  hash?: string;
  callback_id?: string;
  private_metadata?: string;
  state?: { values?: Record<string, Record<string, StateAnswer>> };
  /** The view's blocks (Slack sends them with view_submission). */
  blocks?: { block_id?: string }[];
}

/** Does the submitted view have this block? (Slack only shows an inline error on a block it has.) Without blocks, the state says. */
export function viewHasBlock(view: KudosModalView, blockId: string): boolean {
  if (Array.isArray(view.blocks)) return view.blocks.some((b) => b?.block_id === blockId);
  return blockId in (view.state?.values ?? {});
}

function readMetadata(view: KudosModalView): KudosModalMetadata {
  try {
    const parsed = JSON.parse(view.private_metadata || "{}") as Partial<KudosModalMetadata>;
    if (parsed.source !== "message_shortcut" && parsed.source !== "modal") return { source: "modal" };
    const metadata: KudosModalMetadata = { source: parsed.source };
    if (typeof parsed.contextChannelId === "string") metadata.contextChannelId = parsed.contextChannelId;
    if (typeof parsed.contextMessageTs === "string") metadata.contextMessageTs = parsed.contextMessageTs;
    if (typeof parsed.templateId === "string" && parsed.templateId) metadata.templateId = parsed.templateId;
    if (typeof parsed.typeId === "string" && parsed.typeId && parsed.typeId.length <= 64) metadata.typeId = parsed.typeId;
    if (Number.isSafeInteger(parsed.msgIx) && parsed.msgIx! >= 0 && parsed.msgIx! < 100) metadata.msgIx = parsed.msgIx;
    if (Number.isSafeInteger(parsed.rev) && parsed.rev! > 0) metadata.rev = parsed.rev;
    if (Array.isArray(parsed.g)) {
      const gifs = parsed.g.slice(0, 3).filter(isCompactGif);
      if (gifs.length) metadata.g = gifs;
    }
    if (Number.isSafeInteger(parsed.gr) && parsed.gr! > 0) metadata.gr = parsed.gr;
    if (Number.isSafeInteger(parsed.gn) && parsed.gn! >= 0) metadata.gn = parsed.gn;
    if (parsed.gs === "klipy" || parsed.gs === "giphy") metadata.gs = parsed.gs;
    if (typeof parsed.gq === "string" && parsed.gq.trim()) metadata.gq = parsed.gq.slice(0, 100);
    return metadata;
  } catch {
    // Ignore malformed metadata and treat it as a plain modal.
    return { source: "modal" };
  }
}

function isCompactGif(g: unknown): g is CompactGif {
  if (!g || typeof g !== "object") return false;
  const x = g as Record<string, unknown>;
  const optional = (v: unknown, max: number) => v === undefined || (typeof v === "string" && v.length <= max);
  return (x.p === "c" || x.p === "k" || x.p === "g") && typeof x.u === "string" && x.u.length <= 1000 && optional(x.i, 200) && optional(x.v, 1000) && optional(x.a, 200);
}

/** The message box's block_id: the one the metadata names if Slack sent it, else the latest `message_<n>` there is. */
function currentMessageBlockId(metadata: KudosModalMetadata, state: Record<string, unknown>): string {
  const named = messageBlockId(metadata.rev);
  if (named in state) return named;
  let latest: { id: string; rev: number } | null = null;
  for (const id of Object.keys(state)) {
    const m = /^message(?:_(\d+))?$/.exec(id);
    if (!m) continue;
    const rev = m[1] ? Number(m[1]) : 0;
    if (!latest || rev > latest.rev) latest = { id, rev };
  }
  return latest?.id ?? named;
}

export interface KudosModalAnswers {
  metadata: KudosModalMetadata;
  recipientSlackIds: string[];
  message: string;
  /** Where to show a message error (the box's current block_id). */
  messageBlockId: string;
  /** The preset picked (0 = none). */
  points: number;
  /** What was typed in "Or type any amount" (trimmed), or null when it's empty or not in the form. */
  typedPoints: string | null;
  /** The kudos type picked (null = none). Checked again on the server. */
  typeId: string | null;
  /** What the GIF choice said: "none", or the index of a GIF in the metadata (checked with chosenGif()). Null: no GIF choice in the form. */
  gifChoice: string | null;
}

/** Pull the user's answers out of a view_submission (or block_actions) payload. */
export function readKudosModal(view: KudosModalView): KudosModalAnswers {
  const metadata = readMetadata(view);
  const state = view.state?.values ?? {};
  const messageBlock = currentMessageBlockId(metadata, state);
  return {
    metadata,
    recipientSlackIds: state.recipients?.value?.selected_users ?? [],
    message: state[messageBlock]?.value?.value ?? "",
    messageBlockId: messageBlock,
    points: Number.parseInt(state[POINTS_BLOCK_ID]?.value?.selected_option?.value ?? "0", 10) || 0,
    typedPoints: state[CUSTOM_POINTS_BLOCK_ID]?.value?.value?.trim() || null,
    typeId: cardChoice(state[CARD_TYPE_BLOCK_ID]?.value?.selected_option?.value),
    gifChoice: gifChoiceOf(metadata, state),
  };
}

/** The GIF choice's value: from this form's current choice block (an older one, from before a reload, never counts). */
function gifChoiceOf(metadata: KudosModalMetadata, state: Record<string, Record<string, StateAnswer>>): string | null {
  const value = state[gifChoiceBlockId(metadata.gr)]?.value?.selected_option?.value;
  return typeof value === "string" ? value.slice(0, 20) : null;
}

/**
 * The GIF the giver picked, read from the form's metadata (never a URL the form sent): the radio's
 * value must be the index of one of the GIFs shown, and its URLs must still pass the host
 * allowlist. Anything else (No GIF, a tampered value, a forged host) is no GIF.
 */
export function chosenGif(answers: Pick<KudosModalAnswers, "gifChoice" | "metadata">, env: GifEnv): KudosGif | null {
  const choice = answers.gifChoice;
  if (!choice || choice === NO_GIF_VALUE || !/^[0-2]$/.test(choice)) return null;
  const g = answers.metadata.g?.[Number(choice)];
  if (!g || !isAllowedGifUrl(g.u, env) || (g.v !== undefined && !isAllowedGifUrl(g.v, env))) return null;
  return { provider: PROVIDER_NAMES[g.p], id: g.i?.trim() || null, url: g.u, previewUrl: g.v ?? null, alt: g.a?.trim() || null };
}

function cardChoice(value: string | undefined): string | null {
  return value && value !== NO_CARD_VALUE && value.length <= 64 ? value : null;
}

/**
 * The points for each person a submitted form asks for: the typed amount when one is filled in
 * (it beats the preset), else the preset. A typed amount that isn't a whole number from 1 to the
 * limit is an inline error on its box. Whether this person may give it at all (a typed or
 * non-preset amount is for super admins only) is decided on the server, from the database role.
 */
export function chosenPoints(answers: Pick<KudosModalAnswers, "points" | "typedPoints">): { ok: true; points: number; typed: boolean } | { ok: false; blockId: string; error: string } {
  const typed = parseTypedPoints(answers.typedPoints);
  if (!typed.ok) return { ok: false, blockId: CUSTOM_POINTS_BLOCK_ID, error: typed.message };
  if (typed.amount !== null) return { ok: true, points: typed.amount, typed: true };
  return { ok: true, points: answers.points, typed: false };
}

/** A change in the form that redraws a super admin's gift card line (the picker, the typed amount, the people). */
export function isPointsLineAction(action: { block_id?: string }): boolean {
  return action.block_id === POINTS_BLOCK_ID || action.block_id === CUSTOM_POINTS_BLOCK_ID || action.block_id === RECIPIENTS_BLOCK_ID;
}

/**
 * The same form again with everything the person entered (recipients, message, type, the preset
 * and the typed amount) carried over from `view.state`, every input keeping its block_id so Slack
 * keeps what's in it, and the gift card line worked out again. `points` and `types` come from the
 * server (re-read for this person), never from the payload.
 */
export function kudosModalRedraw(view: KudosModalView, points: ModalPoints | null, types: ModalType[] = [], gifs: GifControls | null = null): Block {
  const answers = readKudosModal(view);
  return kudosModal(
    answers.metadata,
    { recipientSlackIds: answers.recipientSlackIds, message: answers.message, points: answers.points, typedPoints: answers.typedPoints ?? undefined, types, typeId: usable(types, answers.typeId), gifs },
    points,
  );
}

/** New GIFs for the form: a new choice block (the old choice goes), Shuffle's next offset, the service. */
export interface GifPage {
  candidates: GifCandidate[];
  nextOffset: number | null;
  service: GifServiceName | null;
  /** The search these came from (a GIF service and a typed search only). */
  search?: string | null;
}

/** The metadata with a new page of GIFs (none: the GIF fields go). */
export function withGifs(metadata: KudosModalMetadata, page: GifPage | null): KudosModalMetadata {
  const next: KudosModalMetadata = { ...metadata, gr: (metadata.gr ?? 0) + 1 };
  delete next.g;
  delete next.gn;
  delete next.gs;
  delete next.gq;
  if (page && page.candidates.length > 0) {
    next.g = page.candidates.slice(0, 3).map(compactGif);
    if (page.nextOffset !== null) next.gn = page.nextOffset;
    if (page.service) next.gs = page.service;
    if (page.service && page.search?.trim()) next.gq = page.search.trim().slice(0, 100);
  }
  return next;
}

/**
 * The form with new GIFs (Shuffle, Find GIFs for my message, a search): everything the person
 * entered kept, the GIF choice cleared. `page` and `points` come from the server.
 */
export function kudosModalWithGifs(view: KudosModalView, page: GifPage | null, points: ModalPoints | null, types: ModalType[], gifs: GifControls | null): Block {
  const answers = readKudosModal(view);
  return kudosModal(
    withGifs(answers.metadata, gifs ? page : null),
    { recipientSlackIds: answers.recipientSlackIds, message: answers.message, points: answers.points, typedPoints: answers.typedPoints ?? undefined, types, typeId: usable(types, answers.typeId), gifs },
    points,
  );
}

/** What a GIF button or the search box asked for, or null when it isn't one. */
export type GifAction = { kind: "shuffle" } | { kind: "find" } | { kind: "search"; text: string };

export function gifActionOf(action: { action_id?: string; block_id?: string; value?: string }): GifAction | null {
  if (action.action_id === GIF_SHUFFLE_ACTION_ID) return { kind: "shuffle" };
  if (action.action_id === GIF_FIND_ACTION_ID) return { kind: "find" };
  if (action.block_id === GIF_SEARCH_BLOCK_ID) return { kind: "search", text: (action.value ?? "").slice(0, 100) };
  return null;
}

const usable = (types: ModalType[], id: string | null) => (id && types.some((t) => t.id === id) ? id : null);

/** What changed the type: picking one in the dropdown, or Another wording. */
export type TypeAction = { kind: "pick"; typeId: string | null } | { kind: "wording"; typeId: string };

/** The kudos type a block_actions payload is about, or null when it isn't one. */
export function typeActionOf(action: { action_id?: string; block_id?: string; value?: string; selected_option?: { value?: string } | null }): TypeAction | null {
  if (action.block_id === CARD_TYPE_BLOCK_ID) return { kind: "pick", typeId: cardChoice(action.selected_option?.value) };
  if (action.action_id === ANOTHER_WORDING_ACTION_ID && action.value && action.value.length <= 64) return { kind: "wording", typeId: action.value };
  return null;
}

/**
 * The form after a type is picked (or Another wording), or null when it isn't one this giver can
 * use. The message gets the shared prefill rule (applyTemplate(): an empty or unedited box is
 * replaced; their own words are kept and the message goes after them) and, when its text changes,
 * a new block_id (Slack keeps an input's old value otherwise). "No type" keeps the message and
 * clears the card. Recipients and points are carried over from `view.state`. `allTypes` (every
 * type, inactive ones too, so the last message put in is still known) and `usableTypes` (what this
 * giver may pick) come from the server, never the payload.
 */
export async function kudosModalAfterType(
  view: KudosModalView,
  action: TypeAction,
  allTypes: KudosType[],
  usableTypes: ModalType[],
  points: ModalPoints | null,
  gifs: { controls: GifControls | null; page: (type: KudosType, message: string) => Promise<GifPage | null> } = { controls: null, page: async () => null },
): Promise<Block | null> {
  const answers = readKudosModal(view);
  const meta = answers.metadata;
  const initial = { recipientSlackIds: answers.recipientSlackIds, points: answers.points, typedPoints: answers.typedPoints ?? undefined, types: usableTypes, gifs: gifs.controls };
  if (action.kind === "pick" && action.typeId === null) {
    // No type: the message stays exactly as it is; the card, Another wording and the GIFs go.
    return kudosModal(withGifs(meta, null), { ...initial, message: answers.message, typeId: null }, points);
  }
  const picked = usableTypes.find((t) => t.id === action.typeId);
  const type = picked ? allTypes.find((t) => t.id === picked.id) : undefined;
  if (!type) return null;
  const messages = typeMessages(type);
  // A new type loads its GIFs (Another wording keeps the ones shown and the choice).
  const gifMeta = async (m: KudosModalMetadata, message: string) => (action.kind === "pick" ? withGifs(m, gifs.controls ? await gifs.page(type, message) : null) : m);
  if (messages.length === 0) return kudosModal(await gifMeta(meta, answers.message), { ...initial, message: answers.message, typeId: type.id }, points);

  const lastType = meta.typeId ? allTypes.find((t) => t.id === meta.typeId) : undefined;
  const lastText = lastType ? (typeMessages(lastType)[meta.msgIx ?? 0] ?? null) : null;
  let index = 0;
  if (action.kind === "wording") {
    if (messages.length < 2) return null;
    index = nextMessageIndex(meta.typeId === type.id ? (meta.msgIx ?? 0) : -1, messages.length);
  }
  const message = applyTemplate({ current: answers.message, lastInserted: lastText, template: messages[index]! });
  const rev = meta.rev ?? 0;
  const metadata: KudosModalMetadata = { ...meta, typeId: type.id, msgIx: index, rev: message === answers.message ? rev : rev + 1 };
  if (metadata.rev === 0) delete metadata.rev;
  return kudosModal(await gifMeta(metadata, message), { ...initial, message, typeId: type.id }, points);
}
