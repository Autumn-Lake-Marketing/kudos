import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryStore } from "@/lib/data/memory-store";
import type { Kudos } from "@/lib/domain/types";
import { builtinKudosTypes } from "@/lib/kudos/types";
import { cardImageUrl, cardModel } from "@/lib/kudos/card";
import { kudosCard } from "@/lib/slack/cards";
import type { FakeSlackClient } from "@/lib/slack/fake-client";
import { handleInteraction } from "@/lib/slack/handlers";
import { GIVE_KUDOS_ACTION_ID, KUDOS_MODAL_CALLBACK_ID } from "@/lib/slack/ids";
import { CARD_TYPE_BLOCK_ID } from "@/lib/slack/views";
import { KUDOS_CHANNEL, setup } from "../slack/fixtures";

// Round 1 step 8: the Type dropdown in Slack's Give kudos form (re-checked on the server), the
// card picture route (next/og, mocked), the posted image block + "Give Kudos" button with the
// plain card as the fallback, and the same card in the web feed.

const og = vi.hoisted(() => ({ rendered: [] as { element: unknown; options: Record<string, unknown> }[], store: null as unknown as MemoryStore }));
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(element: unknown, options: Record<string, unknown>) {
      og.rendered.push({ element, options });
      return new Response("PNG", { headers: { "content-type": "image/png", ...(options.headers as Record<string, string>) } });
    }
  },
}));
vi.mock("@/lib/data", () => ({ getCardReader: () => og.store }));

const { GET: cardRoute } = await import("@/app/api/cards/[token]/route");

let store: MemoryStore;
let slack: FakeSlackClient;
let deps: ReturnType<typeof setup>["deps"];
let flush: () => Promise<void>;
const STAR = "kudos-type-shining-star";
const WIN = "kudos-type-big-win";

const submission = (typeId: string | null, user = "U0GIVER", viewId = `V${Math.random().toString(36).slice(2, 10)}`) => ({
  type: "view_submission",
  user: { id: user },
  view: {
    id: viewId,
    callback_id: KUDOS_MODAL_CALLBACK_ID,
    private_metadata: JSON.stringify({ source: "modal" }),
    state: {
      values: {
        recipients: { value: { selected_users: ["U0ALICE"] } },
        message: { value: { value: "Shipped the launch in one day!\nAnd fixed the docs." } },
        ...(typeId === undefined ? {} : { [CARD_TYPE_BLOCK_ID]: { value: { selected_option: typeId ? { value: typeId } : null } } }),
      },
    },
  },
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
  ({ store, slack, deps, flush } = setup());
  store.kudosTypes = builtinKudosTypes();
  og.store = store;
  og.rendered = [];
});
afterEach(() => vi.unstubAllEnvs());

async function openForm(user = "U0GIVER") {
  await handleInteraction(deps, { type: "block_actions", user: { id: user }, trigger_id: "t1", actions: [{ action_id: GIVE_KUDOS_ACTION_ID }] } as never);
  return slack.openedViews.at(-1)!.view as { callback_id: string; blocks: { block_id?: string; element?: { options?: { value: string; text: { text: string } }[] } }[] };
}

describe("the Type dropdown", () => {
  it("members see the everyone cards plus 'No card'; admins also see admins-only cards; no cards = no dropdown", async () => {
    const view = await openForm();
    expect(view.callback_id).toBe(KUDOS_MODAL_CALLBACK_ID);
    const options = view.blocks.find((b) => b.block_id === CARD_TYPE_BLOCK_ID)!.element!.options!;
    expect(options[0]!.value).toBe("none");
    expect(options.map((o) => o.value)).toContain(WIN);
    expect(options.map((o) => o.value)).not.toContain(STAR);

    await store.upsertPersonFromSlack({ slackUserId: "U0CARA", email: "cara.chen@example.com", displayName: "Cara", realName: "Cara Chen", avatarUrl: null, title: null, isActive: true, isBot: false });
    const cara = store.people.find((p) => p.slackUserId === "U0CARA")!;
    store.giving.set(cara.id, { personId: cara.id, canGive: null, allowance: null, resetPeriod: null, manualResetAt: null, role: "admin" });
    const admin = await openForm("U0CARA");
    expect(admin.blocks.find((b) => b.block_id === CARD_TYPE_BLOCK_ID)!.element!.options!.map((o) => o.value)).toContain(STAR);

    store.kudosTypes = [];
    expect((await openForm()).blocks.some((b) => b.block_id === CARD_TYPE_BLOCK_ID)).toBe(false);
  });

  it("a forged admins-only card from a member is refused inline and nothing is saved", async () => {
    const res = await handleInteraction(deps, submission(STAR) as never);
    expect(await res.json()).toEqual({ response_action: "errors", errors: { [CARD_TYPE_BLOCK_ID]: "You can't use that kudos type. Pick another one, or send it without a type." } });
    const missing = await handleInteraction(deps, submission("kudos-type-made-up") as never);
    expect(await missing.json()).toMatchObject({ errors: { [CARD_TYPE_BLOCK_ID]: expect.any(String) } });
    store.kudosTypes.find((t) => t.id === WIN)!.isActive = false;
    expect(await (await handleInteraction(deps, submission(WIN) as never)).json()).toMatchObject({ response_action: "errors" });
    await flush();
    expect(store.kudos).toHaveLength(0);
  });
});

describe("posting a kudos with a card", () => {
  it("saves the card and posts the text, the card picture and a Give Kudos button", async () => {
    expect((await handleInteraction(deps, submission(WIN) as never)).status).toBe(200);
    await flush();
    const k = store.kudos[0]!;
    expect(k.typeId).toBe(WIN);
    expect(k.cardToken).toMatch(/^[0-9a-f]{32}$/);
    const post = slack.postsTo(KUDOS_CHANNEL)[0]!;
    expect(post.text).toContain("gave kudos to");
    expect(post.text).toContain("(Big win)");
    const blocks = post.blocks as { type: string; image_url?: string; alt_text?: string; elements?: { action_id?: string; text?: { text: string } }[] }[];
    expect(blocks.map((b) => b.type)).toEqual(["section", "section", "image", "actions", "context"]);
    expect(blocks[2]).toMatchObject({ image_url: `https://kudos-staging.example.com/api/cards/${k.cardToken}`, alt_text: "Big win kudos card" });
    expect(blocks[3]!.elements![0]).toMatchObject({ action_id: GIVE_KUDOS_ACTION_ID, text: { text: "Give Kudos" } });
  });

  it("no card picked: today's plain card", async () => {
    await handleInteraction(deps, submission(null) as never);
    await flush();
    expect(store.kudos[0]!.typeId).toBeNull();
    expect((slack.postsTo(KUDOS_CHANNEL)[0]!.blocks as { type: string }[]).map((b) => b.type)).toEqual(["section", "section", "context"]);
  });

  it("falls back to the plain card without a public site URL, or when Slack refuses the picture", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    await handleInteraction(deps, submission(WIN) as never);
    await flush();
    expect((slack.postsTo(KUDOS_CHANNEL)[0]!.blocks as { type: string }[]).some((b) => b.type === "image")).toBe(false);

    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://kudos-staging.example.com");
    const post = slack.postMessage.bind(slack);
    slack.postMessage = async (m) => {
      if (JSON.stringify(m.blocks ?? []).includes('"type":"image"')) throw new Error("invalid_blocks: downloading image failed");
      return post(m);
    };
    await handleInteraction(deps, submission(WIN) as never);
    await flush();
    const posts = slack.postsTo(KUDOS_CHANNEL);
    expect(posts).toHaveLength(2);
    expect((posts[1]!.blocks as { type: string }[]).map((b) => b.type)).toEqual(["section", "section", "context"]);
  });

  it("kudosCard: the picture and button only with a card", () => {
    const giver = { id: "g", slackUserId: "U1", displayName: "G" } as never;
    const plain = kudosCard({ giver, recipients: [giver], message: "Hi", contextPermalink: null });
    expect(plain.blocks.some((b) => b.type === "image")).toBe(false);
    const withCard = kudosCard({ giver, recipients: [giver], message: "Hi", contextPermalink: null, card: { title: "Big win", imageUrl: "https://x.example.com/api/cards/abc" } });
    expect(withCard.blocks.filter((b) => b.type === "image")).toHaveLength(1);
  });
});

describe("the card picture route", () => {
  it("draws the colour, the headline (first line), the title chip and the image; 404 for anything else", async () => {
    await handleInteraction(deps, submission(WIN) as never);
    await flush();
    const k = store.kudos[0]!;
    // Built-in art is read from public/kudos-types, never fetched.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await cardRoute(new Request(`https://kudos-staging.example.com/api/cards/${k.cardToken}`), { params: Promise.resolve({ token: k.cardToken! }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("max-age");
    const tree = JSON.stringify(og.rendered[0]!.element);
    expect(tree).toContain("Shipped the launch in one day!");
    expect(tree).not.toContain("fixed the docs");
    expect(tree).toContain("Big win");
    expect(tree).toContain("#C98A00");
    expect(tree).toContain("data:image/svg+xml;base64,");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(og.rendered[0]!.options).toMatchObject({ width: 1000, height: 420 });
    fetchSpy.mockRestore();

    for (const token of ["nope", "0".repeat(32), `${k.cardToken}x`]) {
      expect((await cardRoute(new Request("https://x.example.com"), { params: Promise.resolve({ token }) })).status, token).toBe(404);
    }
    // A plain kudos has no picture.
    await handleInteraction(deps, submission(null) as never);
    await flush();
    const plain = store.kudos[1]!;
    expect((await cardRoute(new Request("https://x.example.com"), { params: Promise.resolve({ token: plain.cardToken! }) })).status).toBe(404);
  });

  it("fetches card images only from our own Storage bucket (no other host, no redirects)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.example.com");
    const { cardImageData } = await import("@/lib/kudos/card-image-data");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/PNG; charset=binary" } }));
    for (const src of ["https://169.254.169.254/latest/meta-data", "https://evil.example.com/x.png", "http://project.supabase.example.com/storage/v1/object/public/kudos-type-images/a.png", "https://project.supabase.example.com/storage/v1/object/public/kudos-prize-images/a.png", "/kudos-types/../../.env", "/kudos-types/missing.svg"]) {
      expect(await cardImageData(src), src).toBeNull();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await cardImageData("https://project.supabase.example.com/storage/v1/object/public/kudos-type-images/types/a.png")).toBe("data:image/png;base64,AQID");
    expect(fetchSpy.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
    fetchSpy.mockResolvedValueOnce(new Response("x", { headers: { "content-type": "text/html" } }));
    expect(await cardImageData("https://project.supabase.example.com/storage/v1/object/public/kudos-type-images/types/b.png")).toBeNull();
    fetchSpy.mockRestore();
  });

  it("cardImageUrl / cardModel", () => {
    expect(cardImageUrl({ cardToken: "a".repeat(32) })).toBe(`https://kudos-staging.example.com/api/cards/${"a".repeat(32)}`);
    expect(cardImageUrl({ cardToken: null })).toBeNull();
    expect(cardModel({ message: "Hello &amp; thanks" }, { color: "#F2E55C", title: "Sunny" }, null)).toEqual({ color: "#F2E55C", ink: "#141414", headline: "Hello & thanks", title: "Sunny", imageUrl: null });
  });
});

describe("the web feed card", () => {
  it("a kudos with a card shows the same card (colour, headline, chip, image)", async () => {
    const { KudosItem, buildKudosContext } = await import("@/components/KudosItem");
    const types = builtinKudosTypes();
    const ctx = buildKudosContext([], "Asia/Hebron", new Date(), { types, imageUrl: (t) => t.imageUrl });
    const k: Kudos = { id: "k", giverId: "g", recipientIds: [], templateId: null, message: "Great demo!", source: "modal", contextPermalink: null, slackChannelId: null, slackMessageTs: null, createdAt: new Date(), typeId: WIN, cardToken: "a".repeat(32) };
    const html = renderToStaticMarkup(KudosItem({ kudos: { ...k }, ctx }));
    expect(html).toContain('class="kudos-card ');
    expect(html).toContain("background:#C98A00");
    expect(html).toContain("/kudos-types/trophy.svg");
    expect(html).toContain("Big win");
    const plain = renderToStaticMarkup(KudosItem({ kudos: { ...k, typeId: null }, ctx }));
    expect(plain).not.toContain("kudos-card");
  });
});
