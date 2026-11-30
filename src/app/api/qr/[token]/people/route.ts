import { clientHash, clientIp } from "@/lib/qr/form-token";
import { rateRules } from "@/lib/qr/limits";
import { allowedOrigins, isSameOrigin } from "@/lib/qr/origin";
import { siteUrl } from "@/lib/config";
import { qrTeammate, resolveQrCode } from "@/lib/qr/public";
import { pickerQuery, searchPeople } from "@/lib/qr/scope";

export const dynamic = "force-dynamic";

const MAX_BODY = 1024;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });

/**
 * POST /api/qr/<token>/people {q}: the picker. At most 8 people the code may recognize whose name
 * starts with what was typed (2 letters or more), as {id, displayName} (and the avatar on internal
 * codes, which need sign-in): never an email, title, Slack id or the whole list. Same-origin only;
 * the token must resolve to an active code before anything else is read; rate-limited per client
 * per code and per code. Every refusal is generic.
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
  const over = await store.takeQrRate("lookup", rateRules("lookup", code.id, clientHash(clientIp(request.headers), key)));
  if (over) return json({ error: "Too many searches. Please wait a few minutes." }, 429);
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY) return json({ error: "Type at least 2 letters" }, 400);
  let raw: unknown = null;
  try {
    raw = (JSON.parse(text) as { q?: unknown } | null)?.q ?? null;
  } catch {
    raw = null;
  }
  const query = pickerQuery(raw);
  if (!query) return json({ error: "Type at least 2 letters" }, 400);
  const [people, groups] = await Promise.all([store.listPeople(), code.scope === "groups" ? store.listGroups() : Promise.resolve([])]);
  return json({ people: searchPeople(people, { code, groups, query, excludeId }) });
}
