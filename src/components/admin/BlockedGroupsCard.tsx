import { setGiftCardGroupBlockAction } from "@/app/admin/points-actions";
import { ActionForm } from "@/components/ActionForm";
import type { GroupRow } from "@/lib/points/blocked-groups";

const cards = (n: number) => `${n.toLocaleString("en-US")} card${n === 1 ? "" : "s"}`;

/**
 * Admin → Prizes: the gift card groups the shop never offers (food and drink by default: its
 * restaurants aren't kosher), each with Unblock, and a picker to block another. Every admin.
 */
export function BlockedGroupsCard({ rows }: { rows: readonly GroupRow[] }) {
  const blocked = rows.filter((r) => r.blocked);
  const open = rows.filter((r) => !r.blocked);
  return (
    <section className="card" aria-labelledby="blocked-groups-title" id="blocked-groups">
      <h2 id="blocked-groups-title">Blocked gift card groups</h2>
      <p className="muted">
        Gift cards in a blocked group never show in Rewards or Slack, and the daily sync doesn&apos;t add new ones. Food and drink is blocked
        because its restaurants aren&apos;t kosher.
      </p>
      {blocked.length === 0 ? (
        <p className="muted empty">No groups are blocked.</p>
      ) : (
        <ul className="blocked-groups">
          {blocked.map((g) => (
            <li key={g.id}>
              <span className="pill warn">Blocked</span>
              <div>
                <strong>{g.label}</strong>
                <p className="muted small">{g.archived > 0 ? `${cards(g.archived)} archived` : "No cards"}</p>
              </div>
              <ActionForm
                action={setGiftCardGroupBlockAction}
                submitLabel="Unblock"
                variant="secondary"
                className="inline-action"
                confirmText={`Unblock ${g.label}? The daily sync can add new cards from this group again. Its archived cards stay archived until you restore them.`}
              >
                <input type="hidden" name="group" value={g.id} />
                <input type="hidden" name="blocked" value="0" />
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      {open.length > 0 ? (
        <ActionForm
          action={setGiftCardGroupBlockAction}
          submitLabel="Block group"
          variant="secondary"
          className="inline-form"
          // Back to "Pick a group": the one just blocked leaves the list, and the browser would pick the next.
          resetOnSuccess
          confirmByField={{ name: "group", texts: Object.fromEntries(open.map((g) => [g.id, `Block ${g.label}? Its ${cards(g.active)} leave the shop now (they're archived, and past requests keep working).`])) }}
        >
          <input type="hidden" name="blocked" value="1" />
          <label className="field inline">
            <span>Block another group</span>
            <select name="group" required defaultValue="">
              <option value="" disabled>
                Pick a group
              </option>
              {open.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label} ({cards(g.active)})
                </option>
              ))}
            </select>
          </label>
        </ActionForm>
      ) : null}
    </section>
  );
}
