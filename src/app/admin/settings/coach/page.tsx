import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { BotTokenForm } from "@/components/admin/BotTokenForm";
import { requireAdminPage } from "@/lib/auth/guards";
import { BOT_LIMITS } from "@/lib/coach/limits";
import { BOT_SCOPES, SCOPE_HELP, SCOPE_LABELS, scopesText } from "@/lib/coach/tokens";
import { COACH_TOOLS } from "@/lib/coach/tools";
import { appTimezone, siteUrl } from "@/lib/config";
import { getUserStore } from "@/lib/data";
import type { BotCallOutcome } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";
import { createBotTokenAction, revokeBotTokenAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Kudos Coach" };

const CALLS = 100;
const OUTCOME_LABELS: Record<BotCallOutcome, string> = { ok: "OK", denied: "Denied (scope)", rate_limited: "Rate limited", error: "Error", unauthorized: "Unauthorized" };

/**
 * Admin > Settings > Kudos Coach (admins and super admins; linked from Settings → More settings):
 * the bot tokens the Kudos Coach bot connects with (make one, see them, revoke one) and the latest
 * calls. A token is shown once, when it's made; only its hash is kept.
 */
export default async function CoachSettingsPage() {
  await requireAdminPage("/admin/settings/coach");
  const store = await getUserStore();
  const [tokens, calls] = await Promise.all([store.listBotTokens(), store.listBotCalls({ limit: CALLS })]);
  const timeZone = appTimezone();
  const names = new Map(tokens.map((t) => [t.id, t.name]));
  const base = siteUrl();
  return (
    <main>
      <h1>Kudos Coach</h1>
      <p className="muted">
        The Kudos Coach bot connects to Kudos through its MCP server with a token made here. It can read kudos activity, quiet teammates and teams,
        point budgets, upcoming dates and curated GIFs, and it can draft announcements and proposals. It can&apos;t post, DM anyone or give points:
        its drafts wait in <Link href="/admin/coach-drafts">Coach drafts</Link> until an admin approves them.
      </p>

      <section className="card" aria-labelledby="connect-title">
        <h2 id="connect-title">Connect the bot</h2>
        <dl className="coach-connect">
          <dt>Server URL</dt>
          <dd>
            <code>{base ? `${base}/api/mcp` : "<your Kudos site>/api/mcp"}</code> (MCP, Streamable HTTP)
          </dd>
          <dt>Header</dt>
          <dd>
            <code>Authorization: Bearer &lt;token&gt;</code>
          </dd>
          <dt>Limits</dt>
          <dd>
            {BOT_LIMITS.perMinute} calls a minute and {BOT_LIMITS.perDay.toLocaleString("en-US")} a day per token.
          </dd>
          <dt>Tools</dt>
          <dd>{COACH_TOOLS.map((t) => t.name).join(", ")}</dd>
        </dl>
      </section>

      <section className="card" aria-labelledby="new-token-title">
        <h2 id="new-token-title">Make a token</h2>
        <BotTokenForm action={createBotTokenAction} scopes={BOT_SCOPES.map((s) => ({ id: s, label: SCOPE_LABELS[s], help: SCOPE_HELP[s] }))} />
      </section>

      <section className="card" aria-labelledby="tokens-title">
        <h2 id="tokens-title">Tokens ({tokens.length})</h2>
        {tokens.length === 0 ? (
          <p className="muted empty">No tokens yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Bot</th>
                  <th scope="col">Token</th>
                  <th scope="col">Scopes</th>
                  <th scope="col">Made</th>
                  <th scope="col">Last used</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {tokens.map((t) => (
                  <tr key={t.id}>
                    <td>{t.name}</td>
                    <td>
                      <code>{t.tokenPrefix}…</code>
                    </td>
                    <td>{scopesText(t.scopes)}</td>
                    <td>
                      {formatDateTime(t.createdAt, timeZone)}
                      <span className="muted small"> · {t.createdBy}</span>
                    </td>
                    <td>{t.lastUsedAt ? formatDateTime(t.lastUsedAt, timeZone) : <span className="muted">Never</span>}</td>
                    <td>
                      {t.revokedAt ? (
                        <span className="muted">
                          Revoked {formatDateTime(t.revokedAt, timeZone)}
                          {t.revokedBy ? ` by ${t.revokedBy}` : ""}
                        </span>
                      ) : (
                        <>
                          <span className="pill ok">Active</span>
                          <ActionForm action={revokeBotTokenAction} submitLabel="Revoke" variant="secondary" className="inline-form" confirmText={`Revoke the token for “${t.name}”? The bot's next call is refused, for good.`}>
                            <input type="hidden" name="id" value={t.id} />
                          </ActionForm>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="calls-title">
        <h2 id="calls-title">Latest calls</h2>
        {calls.length === 0 ? (
          <p className="muted empty">No calls yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Bot</th>
                  <th scope="col">Tool</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Arguments</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((c) => (
                  <tr key={c.id}>
                    <td>{formatDateTime(c.createdAt, timeZone)}</td>
                    <td>{c.tokenId ? (names.get(c.tokenId) ?? "A deleted token") : <span className="muted">No valid token</span>}</td>
                    <td>
                      <code>{c.tool}</code>
                    </td>
                    <td>{OUTCOME_LABELS[c.outcome]}</td>
                    <td className="muted small">
                      {c.summary || "—"} · {c.durationMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
