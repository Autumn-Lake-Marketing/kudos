import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildKudosContext, KudosItem } from "@/components/KudosItem";
import type { Kudos, KudosGif, Person } from "@/lib/domain/types";
import { builtinKudosTypes } from "@/lib/kudos/types";

/** The web feed shows a kudos's GIF under its card (step 10): only https URLs on the GIF host allowlist. */

const SUPABASE = "https://abcd1234.supabase.co";
const SITE = "https://kudos.example.com";
const person = (id: string): Person => ({ id, slackUserId: `U-${id}`, email: `${id}@example.com`, displayName: id, realName: null, avatarUrl: null, title: null, isActive: true, isBot: false });
const people = [person("ann"), person("ben")];
const types = builtinKudosTypes();
const ctx = buildKudosContext(people, "Asia/Hebron", new Date("2026-12-15T10:00:00Z"), { types, imageUrl: (t) => t.imageUrl });
const kudos = (gif: KudosGif | null, typeId: string | null = "kudos-type-big-win"): Kudos => ({
  id: "k1",
  giverId: "ann",
  recipientIds: ["ben"],
  templateId: null,
  typeId,
  cardToken: "0123456789abcdef0123456789abcdef",
  message: "Shipped it!",
  source: "modal",
  contextPermalink: null,
  slackChannelId: null,
  slackMessageTs: null,
  createdAt: new Date("2026-12-15T09:00:00Z"),
  gif,
});
const html = (k: Kudos) => renderToStaticMarkup(createElement(KudosItem, { kudos: k, ctx }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
});
afterEach(() => vi.unstubAllEnvs());

describe("KudosItem with a GIF", () => {
  it("no GIF: the card and message as before, no picture added", () => {
    const out = html(kudos(null));
    expect(out).toContain('class="kudos-card');
    expect(out).not.toContain("kudos-gif");
  });

  it("a curated GIF from our Storage: a lazy picture under the card, its alt text, no referrer", () => {
    const url = `${SUPABASE}/storage/v1/object/public/kudos-type-images/gifs/a.gif`;
    const out = html(kudos({ provider: "curated", id: "g1", url, previewUrl: null, alt: "Two people high-fiving" }));
    expect(out).toContain(`<figure class="kudos-gif"><img src="${url}" alt="Two people high-fiving" loading="lazy" referrerPolicy="no-referrer"/></figure>`);
    expect(out.indexOf("kudos-card")).toBeLessThan(out.indexOf("kudos-gif"));
    expect(out).not.toContain("Powered by");
  });

  it("our own site's art loads from this site's path; a KLIPY GIF says Powered by KLIPY; no type still shows its GIF", () => {
    expect(html(kudos({ provider: "curated", id: "g1", url: `${SITE}/kudos-gifs/confetti.gif`, previewUrl: null, alt: null }))).toContain('<img src="/kudos-gifs/confetti.gif" alt="GIF"');
    const klipy = html(kudos({ provider: "klipy", id: "9", url: "https://static.klipy.com/ii/a/1.gif", previewUrl: null, alt: "Yay" }, null));
    expect(klipy).toContain('src="https://static.klipy.com/ii/a/1.gif"');
    expect(klipy).toContain("Powered by KLIPY");
  });

  it("a URL off the allowlist, not https, or a script is never shown", () => {
    for (const url of ["https://evil.example.com/x.gif", "http://static.klipy.com/a.gif", "javascript:alert(1)", `${SITE}/admin`, `${SUPABASE}/storage/v1/object/public/kudos-prize-images/a.gif`]) {
      const out = html(kudos({ provider: "klipy", id: "x", url, previewUrl: null, alt: "x" }));
      expect(out, url).not.toContain("kudos-gif");
      expect(out, url).not.toContain(url);
    }
  });
});
