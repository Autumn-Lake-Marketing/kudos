import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryStore } from "@/lib/data/memory-store";
import type { KudosGif, Person } from "@/lib/domain/types";
import type { FetchLike } from "@/lib/gifs/types";
import { assertValidBlocks } from "@/lib/slack/blockkit";
import { kudosCard, kudosDm } from "@/lib/slack/cards";
import { SlackApiError } from "@/lib/slack/client";
import { GIF_NOT_ADDED_TEXT, handleInteraction } from "@/lib/slack/handlers";
import { KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { chosenGif, metadataJson, type KudosModalMetadata } from "@/lib/slack/views";
import { KUDOS_CHANNEL, setup } from "./fixtures";

/**
 * The GIF section of the Give kudos form and the GIF in the post (step 6). Curated GIFs per type
 * are the source; a GIF service is off unless KUDOS_GIF_PROVIDER and its key are set (here only
 * with a fake fetch: nothing leaves the machine).
 */

interface Element {
  type: string;
  action_id?: string;
  value?: string;
  text?: { type: string; text: string };
  options?: { text: { text: string }; value: string }[];
  initial_option?: { text: { text: string }; value: string };
  placeholder?: { text: string };
  dispatch_action_config?: { trigger_actions_on: string[] };
}
interface ViewBlock {
  type: string;
  block_id?: string;
  image_url?: string;
  alt_text?: string;
  title?: { text: string };
  dispatch_action?: boolean;
  label?: { text: string };
  element?: Element;
  elements?: Element[];
}
interface View {
  private_metadata: string;
  blocks: ViewBlock[];
}

const SUPABASE = "https://abcd1234.supabase.co";
const SITE = "https://kudos.example.com";
const STORAGE = `${SUPABASE}/storage/v1/object/public/kudos-type-images`;
const TEAMWORK = "kudos-type-teamwork";
const GROWTH = "kudos-type-growth";
const BIG_WIN = "kudos-type-big-win";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  vi.stubEnv("KUDOS_GIF_PROVIDER", "");
  vi.stubEnv("KLIPY_APP_KEY", "");
  vi.stubEnv("GIPHY_API_KEY", "");
  vi.stubEnv("KUDOS_GIF_ID_SECRET", "");
});
afterEach(() => vi.unstubAllEnvs());

const block = (view: unknown, blockId: string) => (view as View).blocks.find((b) => b.block_id === blockId);
const images = (view: unknown) => (view as View).blocks.filter((b) => b.type === "image");
const ids = (view: unknown) => (view as View).blocks.map((b) => b.block_id ?? b.type);
const metadataOf = (view: unknown) => JSON.parse((view as View).private_metadata) as KudosModalMetadata;

/** Curated GIFs for a type, as an admin uploads them (gifs/<name>.gif in the kudos-type-images bucket). */
async function addGifs(store: MemoryStore, typeId: string, n: number) {
  for (let i = 0; i < n; i += 1) await store.addCuratedGif({ kind: "type", typeId }, { imagePath: `gifs/${typeId.slice(11)}-${i}.gif`, imageUrl: null, alt: `${typeId.slice(11)} GIF ${i}`, actor: "owner@example.com" });
}

/** The MemoryStore's URL for an upload is a data: URL; these tests stand in for Storage's public URL. */
function withStorageUrls(store: MemoryStore) {
  store.curatedGifUrl = (g) => (g.imagePath ? `${STORAGE}/${g.imagePath}` : g.imageUrl);
}

function gifSetup() {
  const s = setup();
  withStorageUrls(s.store);
  return s;
}

function action(act: Record<string, unknown>, state: { users?: string[]; message?: string; messageBlock?: string; type?: string | null; gifChoice?: [string, string]; search?: string } = {}, metadata: object = { source: "modal" }) {
  const values: Record<string, Record<string, unknown>> = {
    recipients: { value: { selected_users: state.users ?? [] } },
    [state.messageBlock ?? "message"]: { value: { value: state.message ?? "" } },
  };
  if (state.type !== undefined) values.card_type = { value: { selected_option: state.type === null ? null : { value: state.type } } };
  if (state.gifChoice) values[state.gifChoice[0]] = { value: { type: "radio_buttons", selected_option: { value: state.gifChoice[1] } } };
  if (state.search !== undefined) values.gif_search = { value: { type: "plain_text_input", value: state.search } };
  return {
    type: "block_actions",
    user: { id: "U0GIVER" },
    view: { id: "V0FORM", hash: "h1", callback_id: KUDOS_MODAL_CALLBACK_ID, private_metadata: JSON.stringify(metadata), state: { values } },
    actions: [act],
  } as unknown as Parameters<typeof handleInteraction>[1];
}
const pick = (typeId: string | null) => ({ block_id: "card_type", action_id: "value", type: "static_select", selected_option: { value: typeId ?? "none" } });
const shuffle = { block_id: "gif_actions", action_id: "gif_shuffle", type: "button" };
const find = { block_id: "gif_actions", action_id: "gif_find", type: "button" };

function submission(state: { gifChoice?: [string, string]; type?: string; message?: string }, metadata: KudosModalMetadata, viewId = "V0SEND") {
  const values: Record<string, Record<string, unknown>> = {
    recipients: { value: { selected_users: ["U0ALICE", "U0BOB"] } },
    message_1: { value: { value: state.message ?? "Thanks for the launch!" } },
  };
  if (state.type) values.card_type = { value: { selected_option: { value: state.type } } };
  if (state.gifChoice) values[state.gifChoice[0]] = { value: { selected_option: { value: state.gifChoice[1] } } };
  return {
    type: "view_submission",
    user: { id: "U0GIVER" },
    view: { id: viewId, callback_id: KUDOS_MODAL_CALLBACK_ID, private_metadata: JSON.stringify(metadata), state: { values } },
  } as unknown as Parameters<typeof handleInteraction>[1];
}

/** Pick a type and return the redrawn view. */
async function pickType(s: ReturnType<typeof gifSetup>, typeId: string, metadata: object = { source: "modal" }) {
  await handleInteraction(s.deps, action(pick(typeId), { type: typeId }, metadata));
  await s.flush();
  return s.slack.updatedViews.at(-1)!.view;
}

describe("the GIF section in curated mode (the default)", () => {
  it("up to 3 of the type's GIFs as pictures 'GIF 1/2/3', a radio with No GIF picked, Shuffle; no search, no Find, no service line", async () => {
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 5);
    const view = await pickType(s, TEAMWORK);
    expect(ids(view)).toEqual(["recipients", "card_type", "message_1", "type_wording", "image", "image", "image", "gif_choice_1", "gif_actions", "points"]);
    expect(images(view).map((b) => [b.image_url, b.alt_text, b.title!.text])).toEqual([0, 1, 2].map((i) => [`${STORAGE}/gifs/teamwork-${i}.gif`, `teamwork GIF ${i}`, `GIF ${i + 1}`]));
    const choice = block(view, "gif_choice_1")!;
    expect(choice).toMatchObject({ type: "input", optional: true, label: { text: "GIF" } });
    expect(choice.element!.type).toBe("radio_buttons");
    expect(choice.element!.options!.map((o) => [o.text.text, o.value])).toEqual([["GIF 1", "0"], ["GIF 2", "1"], ["GIF 3", "2"], ["No GIF", "none"]]);
    expect(choice.element!.initial_option!.value).toBe("none");
    expect(block(view, "gif_actions")!.elements!.map((e) => e.action_id)).toEqual(["gif_shuffle"]);
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/gif_search|gif_find|Search KLIPY|Powered by|Find GIFs/);
    // Nothing redraws while typing.
    expect(json).not.toContain("on_character_entered");
    // The candidates ride in the metadata (the choice is read from there on submit).
    const meta = metadataOf(view);
    expect(meta).toMatchObject({ typeId: TEAMWORK, gr: 1, gn: 3 });
    expect(meta.g!.map((g) => g.u)).toEqual([0, 1, 2].map((i) => `${STORAGE}/gifs/teamwork-${i}.gif`));
    assertValidBlocks(view as never, "modal");
  });

  it("three or fewer GIFs: no Shuffle; inactive ones are never shown", async () => {
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 4);
    const fourth = (await s.store.listCuratedGifs({ kind: "type", typeId: TEAMWORK }))[3]!;
    await s.store.updateCuratedGif({ kind: "type", typeId: TEAMWORK }, fourth.id, { isActive: false });
    const view = await pickType(s, TEAMWORK);
    expect(images(view)).toHaveLength(3);
    expect(block(view, "gif_actions")).toBeUndefined();
    expect(metadataOf(view).gn).toBeUndefined();
  });

  it("no GIFs for the type, No type, or GIFs turned off by an admin: no GIF section", async () => {
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 2);
    expect(images(await pickType(s, GROWTH))).toHaveLength(0);
    const withGifs = await pickType(s, TEAMWORK);
    expect(images(withGifs)).toHaveLength(2);
    // No type: the GIFs go (and a new choice block next time).
    const none = await pickType(s, "none" as never, metadataOf(withGifs));
    expect(JSON.stringify(none)).not.toMatch(/gif_choice|"image"/);
    expect(metadataOf(none).g).toBeUndefined();
    await s.store.saveGifSettings({ gifsEnabled: false });
    expect(images(await pickType(s, TEAMWORK))).toHaveLength(0);
  });

  it("Shuffle shows the next three of that type's set, wrapping around, with a fresh choice block", async () => {
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 5);
    await addGifs(s.store, GROWTH, 4);
    let view = await pickType(s, TEAMWORK);
    const seen: string[][] = [];
    for (let i = 0; i < 3; i += 1) {
      const meta = metadataOf(view);
      await handleInteraction(s.deps, action(shuffle, { type: TEAMWORK, messageBlock: "message_1", gifChoice: [`gif_choice_${meta.gr}`, "1"] }, meta));
      await s.flush();
      view = s.slack.updatedViews.at(-1)!.view;
      seen.push(images(view).map((b) => b.image_url!.slice(-6, -4)));
      expect(block(view, `gif_choice_${meta.gr! + 1}`)!.element!.initial_option!.value).toBe("none");
    }
    expect(seen).toEqual([["-3", "-4", "-0"], ["-1", "-2", "-3"], ["-4", "-0", "-1"]]);
    // Only Teamwork's GIFs, never Growth's.
    expect(JSON.stringify(s.slack.updatedViews.map((u) => u.view))).not.toContain("growth-");
  });

  it("Another wording and a points change keep the GIFs and the choice block; a new type loads its own set", async () => {
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 5);
    await addGifs(s.store, GROWTH, 2);
    const view = await pickType(s, TEAMWORK);
    const meta = metadataOf(view);
    await handleInteraction(s.deps, action({ block_id: "type_wording", action_id: "another_wording", type: "button", value: TEAMWORK }, { type: TEAMWORK, messageBlock: "message_1", message: "x" }, meta));
    await handleInteraction(s.deps, action({ block_id: "recipients", action_id: "value", type: "multi_users_select" }, { type: TEAMWORK, messageBlock: "message_1", users: ["U0ALICE", "U0BOB"] }, meta));
    await s.flush();
    for (const redraw of s.slack.updatedViews.slice(-2)) {
      expect(block(redraw.view, "gif_choice_1")).toBeDefined();
      expect(images(redraw.view)).toHaveLength(3);
    }
    const growth = await pickType(s, GROWTH, meta);
    expect(images(growth).map((b) => b.image_url)).toEqual([0, 1].map((i) => `${STORAGE}/gifs/growth-${i}.gif`));
    expect(block(growth, "gif_choice_2")).toBeDefined();
  });

  it("a GIF service chosen without its key, or 'off' with keys set: curated only, no HTTP", async () => {
    const s = gifSetup();
    const calls: string[] = [];
    s.deps.gifFetch = async (url) => {
      calls.push(url);
      return { ok: true, status: 200, json: async () => ({}) };
    };
    await addGifs(s.store, TEAMWORK, 2);
    vi.stubEnv("KUDOS_GIF_PROVIDER", "klipy");
    expect(JSON.stringify(await pickType(s, TEAMWORK))).not.toMatch(/gif_search|Search KLIPY/);
    vi.stubEnv("KUDOS_GIF_PROVIDER", "off");
    vi.stubEnv("KLIPY_APP_KEY", "test-key");
    expect(JSON.stringify(await pickType(s, TEAMWORK))).not.toMatch(/gif_search|Search KLIPY/);
    expect(calls).toEqual([]);
  });
});

describe("the GIF section with a GIF service on (off by default)", () => {
  const klipy = (urls: string[]): { fetch: FetchLike; calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      fetch: async (url) => {
        calls.push(url);
        return {
          ok: true,
          status: 200,
          json: async () => ({ result: true, data: { data: urls.map((u, i) => ({ id: i + 1, title: `Party ${i + 1}`, file: { md: { gif: { url: u } }, sm: { gif: { url: u.replace(".gif", "-sm.gif") } } } })), has_next: true } }),
        };
      },
    };
  };

  it("KLIPY on and keyed: its GIFs, the 'Search KLIPY' box (Enter only), Find GIFs for my message and 'Powered by KLIPY'", async () => {
    vi.stubEnv("KUDOS_GIF_PROVIDER", "klipy");
    vi.stubEnv("KLIPY_APP_KEY", "test-key");
    const s = gifSetup();
    const service = klipy(["https://static.klipy.com/ii/a/1.gif", "https://static.klipy.com/ii/a/2.gif", "https://static.klipy.com/ii/a/3.gif", "https://static.klipy.com/ii/a/4.gif"]);
    s.deps.gifFetch = service.fetch;
    const view = await pickType(s, TEAMWORK);
    expect(images(view).map((b) => b.image_url)).toEqual(["https://static.klipy.com/ii/a/1-sm.gif", "https://static.klipy.com/ii/a/2-sm.gif", "https://static.klipy.com/ii/a/3-sm.gif"]);
    expect(block(view, "gif_actions")!.elements!.map((e) => e.text!.text)).toEqual(["Shuffle", "Find GIFs for my message"]);
    const search = block(view, "gif_search")!;
    expect(search).toMatchObject({ dispatch_action: true, optional: true, label: { text: "Search GIFs" } });
    expect(search.element).toMatchObject({ type: "plain_text_input", placeholder: { text: "Search KLIPY" }, dispatch_action_config: { trigger_actions_on: ["on_enter_pressed"] } });
    expect(JSON.stringify(view)).toContain("Powered by KLIPY");
    expect(service.calls).toHaveLength(1);
    // The type's words, then a few from what's in the box (here the type's own prewritten message).
    expect(new URL(service.calls[0]!).searchParams.get("q")).toBe("teamwork high five teammate jumped mattered whole");
    assertValidBlocks(view as never, "modal");

    // Find: the type's words and a few of the message's (never the whole message); a search: its words.
    const meta = metadataOf(view);
    await handleInteraction(s.deps, action(find, { type: TEAMWORK, messageBlock: "message_1", message: "<@U0ALICE> rescued the migration brilliantly today" }, meta));
    await handleInteraction(s.deps, action({ block_id: "gif_search", action_id: "value", type: "plain_text_input", value: "happy dance" }, { type: TEAMWORK, messageBlock: "message_1" }, meta));
    await s.flush();
    expect(service.calls.slice(1).map((u) => new URL(u).searchParams.get("q"))).toEqual(["teamwork high five rescued migration brilliantly", "happy dance"]);
    // Shuffle after a search: more of the same search (the next three of the same batch of 9).
    const searched = metadataOf(s.slack.updatedViews.at(-1)!.view);
    expect(searched).toMatchObject({ gq: "happy dance", gn: 1, gs: "klipy" });
    await handleInteraction(s.deps, action(shuffle, { type: TEAMWORK, messageBlock: "message_1" }, searched));
    await s.flush();
    const last = new URL(service.calls.at(-1)!).searchParams;
    expect([last.get("q"), last.get("page"), last.get("per_page")]).toEqual(["happy dance", "1", "9"]);
    expect(images(s.slack.updatedViews.at(-1)!.view).map((b) => b.image_url)).toEqual(["https://static.klipy.com/ii/a/4-sm.gif"]);
  });

  it("Match my message off: no Find button and only the type's words", async () => {
    vi.stubEnv("KUDOS_GIF_PROVIDER", "klipy");
    vi.stubEnv("KLIPY_APP_KEY", "test-key");
    const s = gifSetup();
    await s.store.saveGifSettings({ matchMessage: false });
    const service = klipy(["https://static.klipy.com/ii/a/1.gif"]);
    s.deps.gifFetch = service.fetch;
    await handleInteraction(s.deps, action(pick(TEAMWORK), { type: TEAMWORK, message: "Brilliant migration work" }));
    await s.flush();
    const view = s.slack.updatedViews.at(-1)!.view;
    expect(JSON.stringify(view)).not.toContain("gif_find");
    expect(new URL(service.calls[0]!).searchParams.get("q")).toBe("teamwork high five");
    await handleInteraction(s.deps, action(find, { type: TEAMWORK, messageBlock: "message_1", message: "Brilliant migration work" }, metadataOf(view)));
    await s.flush();
    expect(service.calls).toHaveLength(1);
  });

  it("the service fails: the type's curated GIFs (and the search box stays)", async () => {
    vi.stubEnv("KUDOS_GIF_PROVIDER", "klipy");
    vi.stubEnv("KLIPY_APP_KEY", "test-key");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 2);
    s.deps.gifFetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    const view = await pickType(s, TEAMWORK);
    expect(images(view).map((b) => b.image_url)).toEqual([0, 1].map((i) => `${STORAGE}/gifs/teamwork-${i}.gif`));
    expect(metadataOf(view).g!.every((g) => g.p === "c")).toBe(true);
    expect(JSON.stringify(view)).toContain("Search KLIPY");
    // The type's own GIFs are never credited to the service (review r1).
    expect(JSON.stringify(view)).not.toContain("Powered by");
  });
});

describe("a GIF problem only ever hides the GIFs (review r1)", () => {
  it("Slack can't load a GIF picture in the form: the form goes through without its GIFs, the type's message and card still change", async () => {
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 3);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    s.slack.refusedImages.add(`${STORAGE}/gifs/teamwork-1.gif`);
    const view = await pickType(s, TEAMWORK);
    expect(s.slack.updatedViews).toHaveLength(1);
    expect(images(view)).toEqual([]);
    expect(JSON.stringify(view)).not.toMatch(/gif_choice|gif_actions/);
    expect(metadataOf(view).g).toBeUndefined();
    expect(metadataOf(view)).toMatchObject({ typeId: TEAMWORK, msgIx: 0, rev: 1 });
    expect(block(view, "card_type")!.element!.initial_option!.value).toBe(TEAMWORK);
    expect(ids(view)).toContain("message_1");
  });

  it("the GIF switches can't be read: no GIF section, and the kudos still sends (without a GIF)", async () => {
    const s = gifSetup();
    await addGifs(s.store, BIG_WIN, 3);
    const meta = metadataOf(await pickType(s, BIG_WIN));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    s.store.getGifSettings = async () => {
      throw new Error("database down");
    };
    expect(images(await pickType(s, BIG_WIN))).toEqual([]);
    expect((await handleInteraction(s.deps, submission({ type: BIG_WIN, gifChoice: [`gif_choice_${meta.gr}`, "0"] }, { ...meta, rev: 1 }))).status).toBe(200);
    await s.flush();
    expect(s.store.kudos).toHaveLength(1);
    expect(s.store.kudos[0]!.gif).toBeUndefined();
  });

  it("a post or DM that may have gone out (a timeout, an HTTP or server error: not Slack refusing the blocks) is never sent again", async () => {
    for (const failure of [new Error("network timeout"), new SlackApiError("chat.postMessage", "http_504"), new SlackApiError("chat.postMessage", "internal_error")]) {
      const s = gifSetup();
      await addGifs(s.store, BIG_WIN, 3);
      const meta = metadataOf(await pickType(s, BIG_WIN));
      vi.spyOn(console, "error").mockImplementation(() => {});
      const post = s.slack.postMessage.bind(s.slack);
      const tries = new Map<string, number>();
      s.slack.postMessage = async (m) => {
        if (m.channel === KUDOS_CHANNEL || m.channel === "U0ALICE") {
          tries.set(m.channel, (tries.get(m.channel) ?? 0) + 1);
          throw failure;
        }
        return post(m);
      };
      await handleInteraction(s.deps, submission({ type: BIG_WIN, gifChoice: [`gif_choice_${meta.gr}`, "0"] }, { ...meta, rev: 1 }));
      await s.flush();
      expect(Object.fromEntries(tries), failure.message).toEqual({ [KUDOS_CHANNEL]: 1, U0ALICE: 1 });
    }
  });

  it("a form update that fails for another reason (not Slack refusing the blocks) keeps its GIFs and isn't sent again", async () => {
    const s = gifSetup();
    await addGifs(s.store, TEAMWORK, 3);
    s.slack.failUpdatesWith = "http_429";
    const sent = vi.spyOn(s.slack, "updateView");
    await handleInteraction(s.deps, action(pick(TEAMWORK), { type: TEAMWORK }));
    await expect(s.flush()).rejects.toThrow(/http_429/);
    // One try, with its GIFs (never a second one without them).
    expect(sent).toHaveBeenCalledTimes(1);
    expect(images(sent.mock.calls[0]![0].view)).toHaveLength(3);
  });
});

describe("sending with a GIF", () => {
  async function formWithGifs(s: ReturnType<typeof gifSetup>) {
    await addGifs(s.store, BIG_WIN, 3);
    return metadataOf(await pickType(s, BIG_WIN));
  }

  it("the choice is read from the metadata and saved once; the post shows it under the card and each DM shows it", async () => {
    const s = gifSetup();
    const meta = await formWithGifs(s);
    await handleInteraction(s.deps, submission({ type: BIG_WIN, gifChoice: [`gif_choice_${meta.gr}`, "1"] }, { ...meta, rev: 1 }));
    await s.flush();
    const kudos = s.store.kudos[0]!;
    expect(kudos.gif).toEqual({ provider: "curated", id: meta.g![1]!.i, url: `${STORAGE}/gifs/big-win-1.gif`, previewUrl: null, alt: "big-win GIF 1" });
    const post = s.slack.postsTo(KUDOS_CHANNEL)[0]!;
    const kinds = post.blocks!.map((b) => (b.type === "image" ? `image:${String(b.image_url).includes("/api/cards/") ? "card" : "gif"}` : b.type));
    expect(kinds).toEqual(["section", "section", "image:card", "image:gif", "actions", "context"]);
    expect(post.blocks!.find((b) => b.type === "image" && b.image_url === kudos.gif!.url)).toMatchObject({ alt_text: "big-win GIF 1" });
    expect(JSON.stringify(post)).not.toContain("Powered by");
    for (const who of ["U0ALICE", "U0BOB"]) expect(JSON.stringify(s.slack.postsTo(who)[0]!.blocks)).toContain(kudos.gif!.url);
  });

  it("No GIF (the default), a tampered value or a forged host: sent without a GIF", async () => {
    const s = gifSetup();
    const meta = await formWithGifs(s);
    const forged = { ...meta, g: [{ ...meta.g![0]!, u: "https://evil.example.com/x.gif" }] };
    const cases: [KudosModalMetadata, [string, string] | undefined][] = [
      [meta, undefined],
      [meta, [`gif_choice_${meta.gr}`, "none"]],
      [meta, [`gif_choice_${meta.gr}`, "7"]],
      [meta, [`gif_choice_${meta.gr}`, "https://evil.example.com/x.gif"]],
      // A choice from before the GIFs were reloaded never counts.
      [meta, [`gif_choice_${meta.gr! - 1}`, "0"]],
      [forged, [`gif_choice_${meta.gr}`, "0"]],
    ];
    for (const [i, [m, choice]] of cases.entries()) {
      expect((await handleInteraction(s.deps, submission({ type: BIG_WIN, gifChoice: choice }, { ...m, rev: 1 }, `V${i}`))).status).toBe(200);
    }
    await s.flush();
    expect(s.store.kudos).toHaveLength(cases.length);
    expect(s.store.kudos.every((k) => !k.gif)).toBe(true);
    expect(JSON.stringify(s.slack.posted)).not.toContain("evil.example.com");
  });

  it("GIFs turned off after the form opened: the choice is ignored", async () => {
    const s = gifSetup();
    const meta = await formWithGifs(s);
    await s.store.saveGifSettings({ gifsEnabled: false });
    await handleInteraction(s.deps, submission({ type: BIG_WIN, gifChoice: [`gif_choice_${meta.gr}`, "0"] }, { ...meta, rev: 1 }));
    await s.flush();
    expect(s.store.kudos[0]!.gif).toBeUndefined();
  });

  it("the GIF can't be saved: the kudos still goes out, without it, and the giver is told in a DM", async () => {
    const s = gifSetup();
    const meta = await formWithGifs(s);
    vi.spyOn(console, "error").mockImplementation(() => {});
    s.store.setKudosGif = async () => {
      throw new Error("database down");
    };
    await handleInteraction(s.deps, submission({ type: BIG_WIN, gifChoice: [`gif_choice_${meta.gr}`, "0"] }, { ...meta, rev: 1 }));
    await s.flush();
    expect(s.store.kudos).toHaveLength(1);
    expect(s.slack.postsTo(KUDOS_CHANNEL)).toHaveLength(1);
    expect(JSON.stringify(s.slack.postsTo(KUDOS_CHANNEL)[0])).not.toContain("gifs/big-win");
    expect(s.slack.postsTo("U0GIVER").map((p) => p.text)).toContain(GIF_NOT_ADDED_TEXT);
  });

  it("Slack can't fetch the GIF: the post goes out without it (card kept), and so do the DMs", async () => {
    const s = gifSetup();
    const meta = await formWithGifs(s);
    vi.spyOn(console, "error").mockImplementation(() => {});
    s.slack.refusedImages.add(`${STORAGE}/gifs/big-win-0.gif`);
    await handleInteraction(s.deps, submission({ type: BIG_WIN, gifChoice: [`gif_choice_${meta.gr}`, "0"] }, { ...meta, rev: 1 }));
    await s.flush();
    const post = s.slack.postsTo(KUDOS_CHANNEL)[0]!;
    expect(JSON.stringify(post)).toContain("/api/cards/");
    expect(JSON.stringify(post)).not.toContain("big-win-0.gif");
    expect(s.slack.postsTo("U0ALICE")).toHaveLength(1);
    expect(s.store.kudos[0]!.slackMessageTs).not.toBeNull();
  });

  it("chosenGif(): only an index of a GIF shown, with allowlisted URLs", () => {
    const env = { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SITE_URL: SITE };
    const metadata: KudosModalMetadata = { source: "modal", g: [{ p: "k", i: "9", u: "https://static.klipy.com/a.gif", v: "https://static.klipy.com/a-sm.gif", a: "Yay" }] };
    expect(chosenGif({ metadata, gifChoice: "0" }, env)).toEqual({ provider: "klipy", id: "9", url: "https://static.klipy.com/a.gif", previewUrl: "https://static.klipy.com/a-sm.gif", alt: "Yay" });
    for (const bad of [null, "none", "1", "-1", "0.0", " 0", "00"]) expect(chosenGif({ metadata, gifChoice: bad }, env), String(bad)).toBeNull();
    expect(chosenGif({ metadata: { ...metadata, g: [{ ...metadata.g![0]!, v: "https://evil.example.com/a.gif" }] }, gifChoice: "0" }, env)).toBeNull();
  });
});

describe("the metadata stays under Slack's 3,000 characters", () => {
  it("with three GIFs at their longest it fits, dropping previews first, then cutting alt text, then GIFs", () => {
    const long = (n: number) => `https://static.klipy.com/${"a".repeat(n - 30)}.gif`;
    const base: KudosModalMetadata = { source: "message_shortcut", contextChannelId: "C0123456789", contextMessageTs: "1700000000.000100", typeId: "00000000-0000-4000-8000-000000000001", msgIx: 2, rev: 12, gr: 9, gn: 6, gs: "klipy", gq: "w".repeat(100) };
    const typical = { ...base, g: [0, 1, 2].map((i) => ({ p: "c" as const, i: "00000000-0000-4000-8000-00000000000" + i, u: `${STORAGE}/gifs/${"x".repeat(36)}.gif`, a: "A".repeat(200) })) };
    expect(metadataJson(typical)).toBe(JSON.stringify(typical));
    expect(metadataJson(typical).length).toBeLessThan(3000);
    const huge = { ...base, g: [0, 1, 2].map(() => ({ p: "k" as const, i: "x".repeat(200), u: long(400), v: long(400), a: "A".repeat(200) })) };
    const fitted = JSON.parse(metadataJson(huge)) as KudosModalMetadata;
    expect(metadataJson(huge).length).toBeLessThan(3000);
    expect(fitted.g).toHaveLength(3);
    expect(fitted.g!.every((g) => g.v === undefined)).toBe(true);
    const enormous = { ...base, g: [0, 1, 2].map(() => ({ p: "k" as const, i: "x".repeat(200), u: long(1000), a: "A".repeat(200) })) };
    expect(metadataJson(enormous).length).toBeLessThan(3000);
    expect((JSON.parse(metadataJson(enormous)) as KudosModalMetadata).g!.length).toBeLessThan(3);
  });
});

describe("the thread GIF hint (step 12a)", () => {
  const p = (id: string, slack: string): Person => ({ id, slackUserId: slack, email: null, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
  it("the post and each DM end with 'Add a GIF: reply in this thread with /giphy', after the card and the GIF", () => {
    const [giver, alice] = [p("g", "U1"), p("a", "U2")];
    const input = { giver, recipients: [alice], message: "Thanks!", contextPermalink: "https://example.slack.com/archives/C1/p1", gif: { provider: "curated" as const, url: `${STORAGE}/gifs/a.gif`, alt: "x" } };
    const lastText = (m: { blocks: Record<string, unknown>[] }) => JSON.stringify(m.blocks.at(-1));
    const post = kudosCard(input);
    const dm = kudosDm({ ...input, recipient: alice, cardPermalink: null, points: 10 });
    for (const m of [post, dm, kudosDm({ ...input, recipient: alice, cardPermalink: "https://example.slack.com/archives/C1/p2" })]) {
      expect(lastText(m)).toContain("Add a GIF: reply in this thread with /giphy");
      expect(m.blocks.findIndex((b) => b.type === "image")).toBeLessThan(m.blocks.length - 1);
      assertValidBlocks(m);
    }
  });
});

describe("the kudos post and DM with a GIF", () => {
  const p = (id: string, slack: string): Person => ({ id, slackUserId: slack, email: null, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
  const [giver, alice, bob] = [p("g", "U1"), p("a", "U2"), p("b", "U3")];
  const input = { giver, recipients: [alice, bob], message: "Thanks for the launch!", contextPermalink: null };
  const card = { title: "Big win", imageUrl: `${SITE}/api/cards/0123456789abcdef0123456789abcdef` };
  const gif: KudosGif = { provider: "curated", id: "g1", url: `${STORAGE}/gifs/a.gif`, previewUrl: null, alt: "High five" };

  it("no GIF: today's post and DM (unchanged blocks but the thread GIF hint line)", () => {
    expect(kudosCard({ ...input, card, gif: null })).toEqual(kudosCard({ ...input, card }));
    expect(kudosCard({ ...input, card })).toEqual({
      text: ":tada: <@U1> gave kudos to <@U2> and <@U3> (Big win)",
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: "*:tada: <@U1> gave kudos to <@U2> and <@U3>*" } },
        { type: "section", text: { type: "mrkdwn", text: ">Thanks for the launch!" } },
        { type: "image", image_url: card.imageUrl, alt_text: "Big win kudos card", title: { type: "plain_text", text: "Big win", emoji: true } },
        { type: "actions", block_id: "kudos_card_actions", elements: [{ type: "button", action_id: "kudos_give_open", text: { type: "plain_text", text: "Give Kudos", emoji: true }, style: "primary" }] },
        { type: "context", elements: [{ type: "mrkdwn", text: "Recognize someone with `/kudos`" }, { type: "mrkdwn", text: "Add a GIF: reply in this thread with /giphy" }] },
      ],
    });
    expect(kudosDm({ ...input, recipient: alice, cardPermalink: null, gif: null })).toEqual(kudosDm({ ...input, recipient: alice, cardPermalink: null }));
  });

  it("with a GIF: the picture under the card (alt text), the same in the DM; the KLIPY line only for a KLIPY GIF", () => {
    const post = kudosCard({ ...input, card, gif });
    const without = kudosCard({ ...input, card });
    expect(post.blocks.filter((b) => !(b.type === "image" && b.image_url === gif.url))).toEqual(without.blocks);
    expect(post.blocks[3]).toEqual({ type: "image", image_url: gif.url, alt_text: "High five" });
    const dm = kudosDm({ ...input, recipient: alice, cardPermalink: null, points: 25, gif });
    expect(dm.blocks[2]).toEqual({ type: "image", image_url: gif.url, alt_text: "High five" });
    expect(JSON.stringify([post, dm])).not.toContain("Powered by");
    const klipyPost = kudosCard({ ...input, gif: { provider: "klipy", url: "https://static.klipy.com/a.gif", alt: null } });
    expect(klipyPost.blocks.slice(2, 4)).toEqual([
      { type: "image", image_url: "https://static.klipy.com/a.gif", alt_text: "GIF" },
      { type: "context", elements: [{ type: "plain_text", text: "Powered by KLIPY", emoji: true }] },
    ]);
    for (const m of [post, dm, klipyPost]) assertValidBlocks(m);
  });

  it("the post's notification text escapes an admin's type title (no pings)", () => {
    expect(kudosCard({ ...input, card: { ...card, title: "<!channel> win" } }).text).not.toContain("<!channel>");
  });
});

describe("the form shows exactly the GIFs its metadata keeps", () => {
  it("GIFs too long for private_metadata aren't offered (the radio never points past what's kept)", async () => {
    const { kudosModal } = await import("@/lib/slack/views");
    const long = (i: number) => `https://static.klipy.com/${String(i).repeat(1)}${"a".repeat(960)}.gif`;
    const metadata: KudosModalMetadata = { source: "modal", typeId: TEAMWORK, msgIx: 0, gr: 1, g: [0, 1, 2].map((i) => ({ p: "k" as const, i: `id-${i}`, u: long(i), a: "A".repeat(200) })) };
    const view = kudosModal(metadata, { types: [{ id: TEAMWORK, title: "Teamwork", emoji: "🤝", messageCount: 3 }], typeId: TEAMWORK, gifs: { service: "klipy", findForMessage: true } }) as unknown as View;
    const kept = metadataOf(view).g!;
    expect(view.private_metadata.length).toBeLessThan(3000);
    expect(kept.length).toBeLessThan(3);
    expect(images(view)).toHaveLength(kept.length);
    expect(block(view, "gif_choice_1")!.element!.options!.map((o) => o.value)).toEqual([...kept.map((_, i) => String(i)), "none"]);
  });
});
