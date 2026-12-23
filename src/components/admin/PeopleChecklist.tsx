import type { Person } from "@/lib/domain/types";

/**
 * Tick boxes for teammates (a group's members, an award's givers). Plain form fields: the server
 * action reads every ticked `name` value. Server-rendered; no script needed.
 */
export function PeopleChecklist({ people, name, checked, legend, hint }: { people: readonly Person[]; name: string; checked: readonly string[]; legend: string; hint?: string }) {
  const ticked = new Set(checked);
  return (
    <fieldset className="field people-checklist">
      <legend>{legend}</legend>
      {hint ? <p className="muted small">{hint}</p> : null}
      {people.length === 0 ? (
        <p className="muted small">No teammates yet. Sync Slack users on the Team tab.</p>
      ) : (
        <ul>
          {people.map((p) => (
            <li key={p.id}>
              <label>
                <input type="checkbox" name={name} value={p.id} defaultChecked={ticked.has(p.id)} /> {p.realName ?? p.displayName}
                {p.email ? <span className="muted small"> · {p.email}</span> : null}
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
