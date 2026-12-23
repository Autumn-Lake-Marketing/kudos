/**
 * One guard for every Block Kit payload we send to Slack (slash replies, response_url replies,
 * chat.postMessage / chat.update, views.open / views.update and `response_action: "update"`).
 *
 * Slack refuses the whole payload when one part breaks its rules (an empty button value, a
 * select with no options, a title over 24 characters…). A slash command then shows
 * `invalid_command_response` and a DM is simply never sent, with nothing in our logs. So:
 *
 * - in tests (`NODE_ENV=test` / Vitest) a problem throws, so a builder can't ship one;
 * - anywhere else it logs one short warning (where + the problem paths, never the payload's
 *   text) and sends a fixed copy: long text clipped, empty optional fields dropped, empty
 *   selects and their blocks removed, lists cut to Slack's limits.
 *
 * Limits are Slack's own (https://api.slack.com/reference/block-kit). Two ids rules: a
 * `block_id` is unique in the whole message / view; an `action_id` is unique within its block
 * (Slack's rule; our modals reuse `value` as the action id of each input block).
 */
import type { Block } from "./client";

export type BlockKitSurface = "message" | "modal" | "home";

const LIMITS = {
  messageBlocks: 50,
  modalBlocks: 100,
  actionsElements: 25,
  contextElements: 10,
  sectionFields: 10,
  id: 255,
  buttonText: 75,
  buttonValue: 2000,
  url: 3000,
  sectionText: 3000,
  fieldText: 2000,
  headerText: 150,
  text: 3000,
  label: 2000,
  hint: 2000,
  placeholder: 150,
  optionText: 75,
  optionValue: 150,
  optionDescription: 75,
  selectOptions: 100,
  radioOptions: 10,
  overflowOptions: 5,
  modalTitle: 24,
  modalButton: 24,
  privateMetadata: 3000,
  confirmTitle: 100,
  confirmText: 300,
  confirmButton: 30,
  altText: 2000,
} as const;

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const LONE_SURROGATES = new RegExp(LONE_SURROGATE.source, "g");
const join = (path: string, key: string) => (path ? `${path}.${key}` : key);

/** Cut `text` to at most `max` UTF-16 units without splitting an emoji (a surrogate pair). */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

/** A plain_text object, clipped to `max` (default: a button's 75). */
export function plainText(text: string, max: number = LIMITS.buttonText): { type: "plain_text"; text: string; emoji: true } {
  return { type: "plain_text", text: clip(text, max), emoji: true };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

class Checker {
  readonly problems: string[] = [];
  private readonly blockIds = new Set<string>();

  constructor(private readonly repair: boolean) {}

  report(path: string, problem: string) {
    this.problems.push(`${path}: ${problem}`);
  }

  /** A text object: {type: plain_text | mrkdwn, text: 1..max}. False = can't be kept. */
  text(obj: unknown, path: string, max: number, plainOnly = false): boolean {
    if (!isObj(obj) || typeof obj.text !== "string" || (obj.type !== "plain_text" && obj.type !== "mrkdwn")) {
      this.report(path, "not a text object");
      return false;
    }
    if (plainOnly && obj.type !== "plain_text") {
      this.report(path, "must be plain_text");
      if (this.repair) obj.type = "plain_text";
    }
    if (obj.text.trim() === "") {
      this.report(path, "empty text");
      return false;
    }
    if (obj.text.length > max) {
      this.report(path, `text over ${max}`);
      if (this.repair) obj.text = clip(obj.text, max);
    }
    return true;
  }

  /** An optional text object (placeholder, hint…): dropped when it can't be kept. */
  optionalText(parent: Obj, key: string, path: string, max: number, plainOnly = false) {
    if (parent[key] === undefined) return;
    if (!this.text(parent[key], join(path, key), max, plainOnly) && this.repair) delete parent[key];
  }

  /** An optional string field (value, url, block_id…): 1..max, or dropped. */
  optionalString(parent: Obj, key: string, path: string, max: number) {
    const value = parent[key];
    if (value === undefined) return;
    if (typeof value !== "string" || value === "") {
      this.report(join(path, key), "empty");
      if (this.repair) delete parent[key];
    } else if (value.length > max) {
      this.report(join(path, key), `over ${max}`);
      if (this.repair) parent[key] = clip(value, max);
    }
  }

  blockId(block: Obj, path: string) {
    this.optionalString(block, "block_id", path, LIMITS.id);
    const id = block.block_id;
    if (typeof id !== "string") return;
    if (this.blockIds.has(id)) {
      this.report(`${path}.block_id`, "duplicate");
      if (this.repair) delete block.block_id;
    } else {
      this.blockIds.add(id);
    }
  }

  confirm(obj: unknown, path: string): boolean {
    if (!isObj(obj)) {
      this.report(path, "not a confirm object");
      return false;
    }
    const ok =
      this.text(obj.title, `${path}.title`, LIMITS.confirmTitle, true) &&
      this.text(obj.text, `${path}.text`, LIMITS.confirmText) &&
      this.text(obj.confirm, `${path}.confirm`, LIMITS.confirmButton, true) &&
      this.text(obj.deny, `${path}.deny`, LIMITS.confirmButton, true);
    return ok;
  }

  option(obj: unknown, path: string): boolean {
    if (!isObj(obj)) {
      this.report(path, "not an option");
      return false;
    }
    if (!this.text(obj.text, `${path}.text`, LIMITS.optionText)) return false;
    if (typeof obj.value !== "string" || obj.value === "") {
      this.report(`${path}.value`, "empty");
      return false;
    }
    if (obj.value.length > LIMITS.optionValue) {
      this.report(`${path}.value`, `over ${LIMITS.optionValue}`);
      return false;
    }
    this.optionalText(obj, "description", path, LIMITS.optionDescription, true);
    return true;
  }

  /** `options` on a select / radio / overflow: min..max valid options, or the element goes. */
  options(el: Obj, path: string, min: number, max: number): boolean {
    if (!Array.isArray(el.options)) {
      if (Array.isArray(el.option_groups)) return true;
      this.report(`${path}.options`, "missing");
      return false;
    }
    const all: unknown[] = el.options;
    const kept = all.filter((o, i) => this.option(o, `${path}.options[${i}]`));
    if (kept.length > max) this.report(`${path}.options`, `more than ${max}`);
    if (this.repair) el.options = kept.slice(0, max);
    if (kept.length < min) {
      this.report(`${path}.options`, `fewer than ${min}`);
      return false;
    }
    const values = new Set((kept as Obj[]).slice(0, max).map((o) => o.value));
    const initial = el.initial_option;
    if (initial !== undefined && (!isObj(initial) || !values.has(initial.value))) {
      this.report(`${path}.initial_option`, "not one of the options");
      if (this.repair) delete el.initial_option;
    }
    return true;
  }

  /** An interactive element (button, select, input…). False = drop it. */
  element(el: unknown, path: string): boolean {
    if (!isObj(el) || typeof el.type !== "string") {
      this.report(path, "not an element");
      return false;
    }
    this.optionalString(el, "action_id", path, LIMITS.id);
    if (el.confirm !== undefined && !this.confirm(el.confirm, `${path}.confirm`) && this.repair) delete el.confirm;
    switch (el.type) {
      case "button":
        if (!this.text(el.text, `${path}.text`, LIMITS.buttonText, true)) return false;
        this.optionalString(el, "value", path, LIMITS.buttonValue);
        this.optionalString(el, "url", path, LIMITS.url);
        if (el.style !== undefined && el.style !== "primary" && el.style !== "danger") {
          this.report(`${path}.style`, "not primary or danger");
          if (this.repair) delete el.style;
        }
        return true;
      case "static_select":
      case "multi_static_select":
        this.optionalText(el, "placeholder", path, LIMITS.placeholder, true);
        return this.options(el, path, 1, LIMITS.selectOptions);
      case "radio_buttons":
      case "checkboxes":
        return this.options(el, path, 1, LIMITS.radioOptions);
      case "overflow":
        return this.options(el, path, 1, LIMITS.overflowOptions);
      case "image":
        this.optionalString(el, "image_url", path, LIMITS.url);
        this.optionalString(el, "alt_text", path, LIMITS.altText);
        if (typeof el.image_url !== "string" || typeof el.alt_text !== "string") {
          this.report(path, "image needs image_url and alt_text");
          return false;
        }
        return true;
      default:
        // plain_text_input, users_select, conversations_select, datepicker, …
        this.optionalText(el, "placeholder", path, LIMITS.placeholder, true);
        return true;
    }
  }

  /** Action ids unique within one block. */
  uniqueActions(elements: unknown[], path: string) {
    const seen = new Set<unknown>();
    elements.forEach((el, i) => {
      if (!isObj(el) || typeof el.action_id !== "string") return;
      if (seen.has(el.action_id)) {
        this.report(`${path}.elements[${i}].action_id`, "duplicate in block");
        if (this.repair) delete el.action_id;
      }
      seen.add(el.action_id);
    });
  }

  /** One block. False = drop it. */
  block(block: unknown, path: string): boolean {
    if (!isObj(block) || typeof block.type !== "string") {
      this.report(path, "not a block");
      return false;
    }
    this.blockId(block, path);
    switch (block.type) {
      case "section": {
        let hasText = false;
        if (block.text !== undefined) {
          hasText = this.text(block.text, `${path}.text`, LIMITS.sectionText);
          if (!hasText && this.repair) delete block.text;
        }
        if (block.fields !== undefined) {
          const fields = Array.isArray(block.fields) ? block.fields : [];
          const kept = fields.filter((f, i) => this.text(f, `${path}.fields[${i}]`, LIMITS.fieldText));
          if (kept.length > LIMITS.sectionFields) this.report(`${path}.fields`, `more than ${LIMITS.sectionFields}`);
          if (this.repair) block.fields = kept.slice(0, LIMITS.sectionFields);
          if (kept.length > 0) hasText = true;
          else if (this.repair) delete block.fields;
        }
        if (block.accessory !== undefined && !this.element(block.accessory, `${path}.accessory`) && this.repair) delete block.accessory;
        if (!hasText) this.report(path, "section needs text or fields");
        return hasText;
      }
      case "header":
        return this.text(block.text, `${path}.text`, LIMITS.headerText, true);
      case "context": {
        const elements = Array.isArray(block.elements) ? block.elements : [];
        const kept = elements.filter((el, i) =>
          isObj(el) && el.type === "image" ? this.element(el, `${path}.elements[${i}]`) : this.text(el, `${path}.elements[${i}]`, LIMITS.text),
        );
        if (kept.length > LIMITS.contextElements) this.report(`${path}.elements`, `more than ${LIMITS.contextElements}`);
        if (this.repair) block.elements = kept.slice(0, LIMITS.contextElements);
        if (kept.length === 0) this.report(`${path}.elements`, "empty");
        return kept.length > 0;
      }
      case "actions": {
        const elements = Array.isArray(block.elements) ? block.elements : [];
        const kept = elements.filter((el, i) => this.element(el, `${path}.elements[${i}]`));
        if (kept.length > LIMITS.actionsElements) this.report(`${path}.elements`, `more than ${LIMITS.actionsElements}`);
        if (this.repair) block.elements = kept.slice(0, LIMITS.actionsElements);
        this.uniqueActions(this.repair ? (block.elements as unknown[]) : kept, path);
        if (kept.length === 0) this.report(`${path}.elements`, "empty");
        return kept.length > 0;
      }
      case "input":
        this.optionalText(block, "hint", path, LIMITS.hint, true);
        return this.text(block.label, `${path}.label`, LIMITS.label, true) && this.element(block.element, `${path}.element`);
      case "image":
        return this.element(block, path);
      default:
        // divider and anything else we don't build: no fields to check.
        return true;
    }
  }

  blocks(parent: Obj, path: string, max: number) {
    if (parent.blocks === undefined) return;
    if (!Array.isArray(parent.blocks)) {
      this.report(path, "blocks is not a list");
      if (this.repair) delete parent.blocks;
      return;
    }
    const kept = parent.blocks.filter((b, i) => this.block(b, `blocks[${i}]`));
    if (kept.length > max) this.report("blocks", `more than ${max}`);
    if (this.repair) parent.blocks = kept.slice(0, max);
  }

  /** Every string: no lone surrogates (half an emoji makes the JSON invalid for Slack). */
  strings(value: unknown, path: string): unknown {
    if (typeof value === "string") {
      if (!LONE_SURROGATE.test(value)) return value;
      this.report(path, "half an emoji");
      return value.replace(LONE_SURROGATES, "");
    }
    if (Array.isArray(value)) return value.map((v, i) => this.strings(v, `${path}[${i}]`));
    if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.strings(v, join(path, k))]));
    return value;
  }
}

function inspect(payload: Obj, surface: BlockKitSurface, repair: boolean): { value: Obj; problems: string[] } {
  const c = new Checker(repair);
  const value = c.strings(structuredClone(payload), "") as Obj;
  if (surface === "home") {
    // The App Home tab (views.publish): no title or buttons of its own, up to 100 blocks.
    if (value.type !== "home") c.report("type", "not a home view");
    c.optionalString(value, "callback_id", "", LIMITS.id);
    c.blocks(value, "blocks", LIMITS.modalBlocks);
    if (!Array.isArray(value.blocks) || value.blocks.length === 0) {
      c.report("blocks", "a home view needs at least one block");
      if (repair) value.blocks = [{ type: "section", text: { type: "mrkdwn", text: "Nothing to show right now." } }];
    }
  } else if (surface === "modal") {
    if (value.type !== "modal") c.report("type", "not a modal");
    if (!c.text(value.title, "title", LIMITS.modalTitle, true) && repair) value.title = plainText("Kudos");
    c.optionalText(value, "submit", "", LIMITS.modalButton, true);
    c.optionalText(value, "close", "", LIMITS.modalButton, true);
    c.optionalString(value, "callback_id", "", LIMITS.id);
    if (typeof value.private_metadata === "string" && value.private_metadata.length > LIMITS.privateMetadata) {
      c.report("private_metadata", `over ${LIMITS.privateMetadata}`);
      // Clipping would break its JSON: drop it (the handlers treat a missing one as out of date).
      if (repair) delete value.private_metadata;
    }
    c.blocks(value, "blocks", LIMITS.modalBlocks);
    if (!Array.isArray(value.blocks) || value.blocks.length === 0) {
      c.report("blocks", "a modal needs at least one block");
      if (repair) value.blocks = [{ type: "section", text: { type: "mrkdwn", text: "Nothing to show right now." } }];
    }
  } else {
    // The message's own text is the notification / fallback: never empty.
    if (typeof value.text !== "string" || value.text.trim() === "") {
      c.report("text", "empty");
      if (repair) value.text = "Kudos";
    }
    c.blocks(value, "blocks", LIMITS.messageBlocks);
  }
  // Text, values and ids anywhere must not be empty strings (Slack refuses "" for all of them).
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (isObj(v))
      for (const [k, x] of Object.entries(v)) {
        if (x === "" && ["value", "action_id", "block_id", "url", "callback_id", "image_url", "alt_text"].includes(k)) {
          c.report(join(path, k), "empty");
          if (repair) delete v[k];
        } else walk(x, join(path, k));
      }
  };
  walk(value.blocks, "blocks");
  return { value, problems: [...new Set(c.problems)] };
}

/** What's wrong with a message (`{text, blocks}`) or a modal view, as short paths (empty = valid). */
export function blockKitProblems(payload: Obj | readonly Block[], surface: BlockKitSurface = "message"): string[] {
  const body = Array.isArray(payload) ? { text: "x", blocks: payload } : (payload as Obj);
  return inspect(body, surface, false).problems;
}

/** Throws (listing the problems) unless the message or view is valid Block Kit. */
export function assertValidBlocks(payload: Obj | readonly Block[], surface: BlockKitSurface = "message"): void {
  const problems = blockKitProblems(payload, surface);
  if (problems.length > 0) throw new BlockKitError(problems);
}

export class BlockKitError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid Block Kit: ${problems.slice(0, 10).join("; ")}`);
    this.name = "BlockKitError";
  }
}

/** A fixed copy (for production): what's broken is clipped or dropped. */
export function repairBlocks<T extends Obj>(payload: T, surface: BlockKitSurface): { value: T; problems: string[] } {
  const { value, problems } = inspect(payload, surface, true);
  return { value: value as T, problems };
}

// Vitest sets NODE_ENV=test.
const strict = () => process.env.NODE_ENV === "test";

/**
 * Check a payload just before it goes to Slack. Tests: throws. Otherwise: one short warning
 * (where, and the problem paths only) and the repaired copy.
 */
export function guardBlockKit<T extends Obj>(payload: T, surface: BlockKitSurface, where: string): T {
  const { value, problems } = inspect(payload, surface, !strict());
  if (problems.length === 0) return payload;
  if (strict()) throw new BlockKitError(problems);
  console.warn(`Slack Block Kit fixed before ${where} (${problems.length}): ${problems.slice(0, 5).join("; ")}`);
  return value as T;
}

/** A message for Slack (`{text, blocks?}` plus anything else), checked. */
export function guardMessage<T extends { text: string; blocks?: Block[] }>(message: T, where: string): T {
  return guardBlockKit(message as unknown as Obj, "message", where) as unknown as T;
}

/** An App Home view, checked. */
export function guardHomeView(view: Block, where: string): Block {
  return guardBlockKit(view, "home", where);
}

/** A modal view, checked. */
export function guardView(view: Block, where: string): Block {
  return guardBlockKit(view, "modal", where);
}

/**
 * The JSON answer to a Slack request: a slash reply (`text` / `blocks`) or a view submission's
 * `response_action: "update" | "push"` view, checked first.
 */
export function slackJson(body: Obj): Response {
  let out = body;
  if (isObj(body.view)) out = { ...body, view: guardView(body.view, "response_action") };
  else if (typeof body.text === "string") out = guardMessage(body as Obj & { text: string }, "slash reply");
  return Response.json(out);
}
