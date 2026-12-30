import { siteUrl } from "@/lib/config";
import { checkFormToken, clientHash, clientIp, personClientHash } from "@/lib/qr/form-token";
import { clientRules, codeRules } from "@/lib/qr/limits";
import { allowedOrigins, isSameOrigin } from "@/lib/qr/origin";
import { qrTeammate, resolveQrCode } from "@/lib/qr/public";
import { pickerQuery, searchPeople } from "@/lib/qr/scope";

export const dynamic = "force-dynamic";

const MAX_BODY = 1024;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });

/**
 * POST /api/qr/<token>/people {q, formToken}: the picker. At most 8 people the code may recognize
 * whose name starts with what was typed (a word of 2 letters or more), as {id, displayName} (and the
 * avatar on internal codes, which need sign-in): never an email, title, Slack id or the whole list.
 * Same-origin only; the token must resolve to an active code before anything else is read; the
 * page's signed form token must come with it (so a search follows a page load); then one lookup is
 * counted for the client (30 in 10 minutes and 300 a day; a visitor by their address, a teammate
 * by who they are) and only then for the code (2,000 a day). Every refusal is generic.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOrigin(request.headers.get("origin"), allowedOrigins(request.headers, siteUrl()))) return json({ error: "Not allowed" }, 403);
  const { token } = await params;
  const resolved = await resolveQrCode(token);
  if (!resolved) return json({ error: "This code isn't active" }, 404);
  const { code, store, key } = resolved;
  let excludeId: string | null = null;
  if (code.mode === "internal") {
    const me = await qrTeammate();
    if (!me.ok) return json({ error: "Please sign in" }, 401);
    excludeId = me.person.id;
  }
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY) return json({ error: "Type at least 2 letters" }, 400);
  let body: { q?: unknown; formToken?: unknown } | null = null;
  try {
    body = JSON.parse(text) as { q?: unknown; formToken?: unknown } | null;
  } catch {
    body = null;
  }
  const form = checkFormToken(typeof body?.formToken === "string" ? body.formToken : "", { key, codeId: code.id, now: new Date(), minAgeMs: 0 });
  if (!form.ok) return json({ error: "This page is out of date. Reload it to search." }, 403);
  const query = pickerQuery(body?.q ?? null);
  if (!query) return json({ error: "Type at least 2 letters" }, 400);
  const client = excludeId ? personClientHash(excludeId, key) : clientHash(clientIp(request.headers), key);
  const over = await store.takeQrRate("lookup", clientRules("lookup", code.id, client));
  if (over) return json({ error: over.startsWith("client-day:") ? "That's a lot of searches for one day. Please try again tomorrow." : "Too many searches. Please wait a few minutes." }, 429);
  if (await store.takeQrRate("lookup", codeRules("lookup", code.id))) return json({ error: "Search is busy right now. Please try again later." }, 429);
  const [people, groups] = await Promise.all([store.listPeople(), code.scope === "groups" ? store.listGroups() : Promise.resolve([])]);
  return json({ people: searchPeople(people, { code, groups, query, excludeId }) });
}
