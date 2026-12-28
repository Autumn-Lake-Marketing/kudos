import type { AllowancePeriod, GifProviderName, KudosGif, KudosSource, KudosType } from "@/lib/domain/types";
import { isAllowedGifUrl } from "@/lib/gifs/hosts";
import type { GifCandidate, GifEnv, GifServiceName } from "@/lib/gifs/types";
import { MAX_MESSAGE_LENGTH, applyTemplate, capText } from "@/lib/kudos/templates";
import { nextMessageIndex, typeMessages, typeOptionLabel } from "@/lib/kudos/types";
import { centsForPoints, moneyText, rateRuleText } from "@/lib/points/amounts";
import { pointsOptionLabel, pointsTotalText } from "@/lib/points/entry";
import { periodPhrase, UNLIMITED_GIVING_TEXT } from "@/lib/points/giving";
import { isPresetAmount, MAX_POINTS_PER_PERSON, parseTypedPoints } from "@/lib/points/math";
import { formatCalendarDate, type CalendarDate } from "@/lib/time/zoned";
import type { Block } from "./client";
import { KUDOS_MODAL_CALLBACK_ID } from "./ids";

export const MAX_RECIPIENTS = 10;
export { MAX_MESSAGE_LENGTH };

/** Slack's limit for a button's (or an option's) text. */
export const MAX_BUTTON_TEXT = 75;

/** The points field, the total line under it, and the people picker (which redraws the line). */
export const POINTS_BLOCK_ID = "points";
export const POINTS_VALUE_BLOCK_ID = "points_value";
export const RECIPIENTS_BLOCK_ID = "recipients";
/** A super admin's box for any amount, under the presets (its amount wins over the preset). */
export const CUSTOM_POINTS_BLOCK_ID = "points_custom";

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
 * The metadata cut to fit Slack's 3,000 characters: GIF previews go first, then long alt text is
 * cut, then GIFs from the end. The form shows exactly the GIFs that are left (the choice is an
 * index into them).
 */
export function fitMetadata(metadata: KudosModalMetadata): KudosModalMetadata {
  const limit = MAX_METADATA - 100;
  const size = (m: KudosModalMetadata) => JSON.stringify(m).length;
  if (size(metadata) <= limit || !metadata.g?.length) return metadata;
  let fitted: KudosModalMetadata = { ...metadata, g: metadata.g.map(({ v: _preview, ...g }) => g) };
  if (size(fitted) > limit) fitted = { ...fitted, g: fitted.g!.map((g) => (g.a && g.a.length > 40 ? { ...g, a: capText(g.a, 40) } : g)) };
  while (size(fitted) > limit && fitted.g?.length) {
    const g = fitted.g.slice(0, -1);
    fitted = { ...fitted, g: g.length ? g : undefined };
    if (!g.length) delete fitted.g;
  }
  return fitted;
}

/** The metadata as JSON, always under Slack's 3,000 characters (fitMetadata()). */
export function metadataJson(metadata: KudosModalMetadata): string {
  return JSON.stringify(fitMetadata(metadata));
}

export interface KudosModalInitial {
  recipientSlackIds?: string[];
  message?: string;
  /** Points for each person (a preset; a super admin any amount up to the limit). */
  points?: number;
  /** On a redraw: what's in a super admin's custom amount box (null = nothing). Left out: a form just opened. */
  typedPoints?: string | null;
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

const pointsWord = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "point" : "points"}`;

/**
 * What the chosen amount is worth in gift cards, for a super admin: "50 points = $5.00 in gift
 * cards (10 points = $1)." with nobody picked, "1 person × 50 points = 50 points = …" or
 * "3 people × 50 points = 150 points = $15.00 in gift cards (10 points = $1)." Nothing chosen: just
 * the rate ("10 points = $1 in gift cards."; rateRuleText()). No point value: null (no line).
 * Cents are whole and rounded down, as maxClaim() rounds. (The form's total line is
 * pointsTotalText(), which says the same for two or more people.)
 */
export function giftCardValueText(perPerson: number | null, people: number, dollarsPerPoint: number): string | null {
  if (!hasPointValue(dollarsPerPoint)) return null;
  const rate = rateRuleText(dollarsPerPoint)!;
  if (!perPerson || perPerson <= 0) return `${rate} in gift cards.`;
  const count = Math.max(0, people);
  const total = perPerson * Math.max(1, count);
  const amount = `${pointsWord(total)} = ${moneyText(centsForPoints(total, dollarsPerPoint)!)} in gift cards (${rate}).`;
  return count > 0 ? `${count} ${count === 1 ? "person" : "people"} × ${pointsWord(perPerson)} = ${amount}` : amount;
}

export const POINTS_PLACEHOLDER = "Pick an amount";
/**
 * A super admin's two fields. The presets always have a choice ("No points" to start with), so that
 * field isn't optional: Slack would add "(optional)" to its label, which read as if points were. The
 * box is the optional one, and its label says on its own that any number can be typed.
 */
export const PRESET_POINTS_LABEL = "Points for each person: pick a preset";
export const CUSTOM_POINTS_LABEL = "Or enter any custom amount";
export const CUSTOM_POINTS_PLACEHOLDER = "Any whole number, like 75";
export const CUSTOM_POINTS_HINT = `Points for each person, from 1 to ${MAX_POINTS_PER_PERSON.toLocaleString("en-US")}. Used instead of the preset. Press Enter to see the total.`;

/** What each field starts with. preset: "0" = none; typed: null = an empty box (always null for anyone but a super admin). */
function startingPoints(points: ModalPoints, initial: KudosModalInitial): { preset: number; typed: string | null } {
  const picked = initial.points ?? 0;
  const amount = Number.isSafeInteger(picked) && picked > 0 && picked <= MAX_POINTS_PER_PERSON ? picked : 0;
  const isPreset = isPresetAmount(amount, points.options);
  if (!points.unlimited) return { preset: isPreset && amount <= points.remaining ? amount : 0, typed: null };
  // A form just opened with another amount (`/kudos @a +37` with no message): it goes in the box. On a
  // redraw it stays in the field it was picked in (a form opened before the box), as Slack keeps it there.
  if (initial.typedPoints === undefined && amount > 0 && !isPreset) return { preset: 0, typed: String(amount) };
  return { preset: amount, typed: initial.typedPoints ?? null };
}

function allowanceHint(points: ModalPoints): string {
  const reset = points.resetsOn ? formatCalendarDate(points.resetsOn) : null;
  const when = periodPhrase(points.period ?? "monthly");
  return points.remaining > 0
    ? `You have ${points.remaining} of ${points.allowance} points left to give ${when}. ${reset ? `Your allowance resets on ${reset}.` : "An admin resets your allowance."}`
    : `You've given all ${points.allowance} of your points ${when}. ${reset ? `They reset on ${reset}` : "An admin resets them"}; kudos without points still work.`;
}

/**
 * The points section. Everyone has the presets (block `points`, action `value`): an external_select
 * the options endpoint fills (/api/slack/options). A super admin also has a plain number box under it
 * for any amount (block `points_custom`; what's typed there wins, chosenPoints()) and sees dollars;
 * everyone else picks a preset and sees points only (no rate, no "$", no typing wording). Under them,
 * the total for two or more people, redrawn when the people or either amount change (the box on
 * Enter: a redraw while typing would take the cursor out of it).
 */
function pointsBlocks(points: ModalPoints, initial: KudosModalInitial): Block[] {
  const superAdmin = points.unlimited === true;
  const showDollars = superAdmin && hasPointValue(points.dollarsPerPoint);
  const { preset, typed } = startingPoints(points, initial);
  const option = { text: plain(pointsOptionLabel(preset, { presets: points.options, dollarsPerPoint: points.dollarsPerPoint ?? 0, showDollars })), value: String(preset) };
  const rate = showDollars ? rateRuleText(points.dollarsPerPoint ?? 0) : null;
  const hint = superAdmin ? [rate ? `${rate}.` : null, `${UNLIMITED_GIVING_TEXT}.`].filter(Boolean).join(" ") : allowanceHint(points);
  const blocks: Block[] = [
    {
      type: "input",
      block_id: POINTS_BLOCK_ID,
      optional: !superAdmin,
      // Picking an amount redraws the total line (views.update after the ack).
      dispatch_action: true,
      label: plain(superAdmin ? PRESET_POINTS_LABEL : "Points for each person"),
      hint: plain(hint),
      element: {
        type: "external_select",
        action_id: "value",
        min_query_length: 0,
        placeholder: plain(POINTS_PLACEHOLDER),
        initial_option: option,
      },
    },
  ];
  const custom = parseTypedPoints(typed);
  if (superAdmin) {
    blocks.push({
      type: "input",
      block_id: CUSTOM_POINTS_BLOCK_ID,
      optional: true,
      dispatch_action: true,
      label: plain(CUSTOM_POINTS_LABEL),
      hint: plain(CUSTOM_POINTS_HINT),
      element: {
        type: "number_input",
        action_id: "value",
        is_decimal_allowed: false,
        // The limit is checked on submit, with an inline error that names it.
        min_value: "1",
        placeholder: plain(CUSTOM_POINTS_PLACEHOLDER),
        ...(custom.ok && custom.amount !== null ? { initial_value: String(custom.amount) } : {}),
        dispatch_action_config: { trigger_actions_on: ["on_enter_pressed"] },
      },
    });
  }
  // What sending it now would give each person: the box, else the preset (none while the box has a mistake).
  const amount = custom.ok ? (custom.amount ?? preset) : 0;
  const people = Math.min(initial.recipientSlackIds?.length ?? 0, MAX_RECIPIENTS);
  const line = [
    // Both are filled in: say which one counts.
    custom.ok && custom.amount !== null && preset > 0 ? `Using your custom amount (${pointsWord(custom.amount)}), not the preset. Clear it to use the preset.` : null,
    pointsTotalText({ perPerson: amount, people, unlimited: superAdmin, remaining: points.remaining, dollarsPerPoint: showDollars ? (points.dollarsPerPoint ?? 0) : 0 }),
  ]
    .filter(Boolean)
    .join(" ");
  if (line) blocks.push({ type: "context", block_id: POINTS_VALUE_BLOCK_ID, elements: [{ type: "plain_text", text: line, emoji: true }] });
  return blocks;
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
export const GIF_CREDIT_BLOCK_ID = "gif_credit";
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
  }
  // The service's credit only on GIFs it supplied (a fallback to the type's own GIFs has none).
  if (metadata.gs && gifs.length > 0) {
    blocks.push({ type: "context", block_id: GIF_CREDIT_BLOCK_ID, elements: [{ type: "plain_text", text: `Powered by ${SERVICE_LABELS[metadata.gs]}`, emoji: true }] });
  }
  return blocks;
}

/** Does this form show GIF pictures? */
export function hasGifPictures(view: Block): boolean {
  return Array.isArray(view.blocks) && (view.blocks as { type?: string }[]).some((b) => b.type === "image");
}

/**
 * The same form without its GIF section (and without the GIFs in its metadata): what's sent when
 * Slack refuses the form because it can't load a GIF picture, so the type's message and card
 * still change. A GIF problem only ever hides the GIFs.
 */
export function withoutGifSection(view: Block): Block {
  const gifBlock = (b: { type?: string; block_id?: string }) =>
    b.type === "image" || b.block_id === GIF_ACTIONS_BLOCK_ID || b.block_id === GIF_SEARCH_BLOCK_ID || b.block_id === GIF_CREDIT_BLOCK_ID || (b.block_id ?? "").startsWith(`${GIF_CHOICE_PREFIX}_`);
  let metadata = view.private_metadata;
  try {
    const parsed = JSON.parse(String(view.private_metadata ?? "{}")) as KudosModalMetadata;
    delete parsed.g;
    delete parsed.gn;
    delete parsed.gs;
    delete parsed.gq;
    metadata = JSON.stringify(parsed);
  } catch {
    // Not ours to fix: leave it as it was.
  }
  return { ...view, private_metadata: metadata, blocks: ((view.blocks as { type?: string; block_id?: string }[]) ?? []).filter((b) => !gifBlock(b)) };
}

const clipAlt = (text: string) => capText(text, 2000);

export function kudosModal(
  wanted: KudosModalMetadata,
  initial: KudosModalInitial = {},
  points: ModalPoints | null = null,
): Block {
  // What fits in private_metadata is what the form shows (a GIF that didn't fit isn't offered).
  const metadata = fitMetadata(wanted);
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
      // With points, a change of people redraws the total line.
      ...(points ? { dispatch_action: true } : {}),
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
    private_metadata: JSON.stringify(metadata),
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
  /** The amount picked in the points field (0 = none, or not a valid amount). */
  points: number;
  /** The points field's value as sent (checked by chosenPoints()). */
  pointsRaw: string | null;
  /** What a super admin typed in the custom amount box (trimmed), or null when it's empty or not in the form. */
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
    points: pointsValueOf(state[POINTS_BLOCK_ID]?.value?.selected_option?.value),
    pointsRaw: state[POINTS_BLOCK_ID]?.value?.selected_option?.value?.trim() || null,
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

/** The amount picked, as a whole number from 0 to the limit (anything else reads as none here; chosenPoints() refuses it). */
function pointsValueOf(value: string | undefined): number {
  const parsed = parseTypedPoints(value);
  return parsed.ok && parsed.amount !== null ? parsed.amount : 0;
}

function cardChoice(value: string | undefined): string | null {
  return value && value !== NO_CARD_VALUE && value.length <= 64 ? value : null;
}

/**
 * The points for each person a submitted form asks for: what a super admin typed in the custom
 * amount box (`points_custom`) when it's filled in, else the amount picked in the presets field (a
 * whole number from 1 to the limit, or none). A value that isn't a whole number in range is an inline
 * error on its field. Whether this person may give it at all
 * (a non-preset amount is for super admins only) is decided on the server, from the database role.
 */
export function chosenPoints(answers: Pick<KudosModalAnswers, "pointsRaw" | "typedPoints">): { ok: true; points: number; typed: boolean } | { ok: false; blockId: string; error: string } {
  const typed = parseTypedPoints(answers.typedPoints);
  if (!typed.ok) return { ok: false, blockId: CUSTOM_POINTS_BLOCK_ID, error: typed.message };
  if (typed.amount !== null) return { ok: true, points: typed.amount, typed: true };
  const raw = answers.pointsRaw;
  if (raw === null || /^0+$/.test(raw)) return { ok: true, points: 0, typed: false };
  const picked = parseTypedPoints(raw);
  if (!picked.ok) return { ok: false, blockId: POINTS_BLOCK_ID, error: picked.message };
  return { ok: true, points: picked.amount ?? 0, typed: false };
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
    { recipientSlackIds: answers.recipientSlackIds, message: answers.message, points: answers.points, typedPoints: answers.typedPoints, types, typeId: usable(types, answers.typeId), gifs },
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
    { recipientSlackIds: answers.recipientSlackIds, message: answers.message, points: answers.points, typedPoints: answers.typedPoints, types, typeId: usable(types, answers.typeId), gifs },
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
  const initial = { recipientSlackIds: answers.recipientSlackIds, points: answers.points, typedPoints: answers.typedPoints, types: usableTypes, gifs: gifs.controls };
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
