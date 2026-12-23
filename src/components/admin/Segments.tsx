import { ActionForm } from "@/components/ActionForm";
import { deleteSegmentAction, saveSegmentAction } from "@/app/admin/segments-actions";
import type { ResolvedSegment } from "@/lib/analytics/segments";
import type { AnalyticsSegment, KudosGroup } from "@/lib/domain/types";

/**
 * The Analytics segment picker: Everyone, a saved segment, or groups picked for this view only.
 * Plain GET forms (they keep the range), so a view is a link an admin can share with another admin.
 */
export function SegmentPicker({ range, segment, segments, groups }: { range: string; segment: ResolvedSegment; segments: readonly AnalyticsSegment[]; groups: readonly KudosGroup[] }) {
  const savedId = segment.request.kind === "segment" ? segment.request.segmentId : "";
  const picked = new Set(segment.request.kind === "groups" ? segment.groupIds : []);
  return (
    <div className="segment-picker" role="group" aria-label="Segment">
      <form method="get" action="/admin" className="inline-form">
        <input type="hidden" name="range" value={range} />
        <label className="field">
          <span>Segment</span>
          <select name="segment" defaultValue={savedId}>
            <option value="">Everyone</option>
            {segments.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="button secondary">
          Show
        </button>
      </form>
      {groups.length > 0 ? (
        <details className="segment-groups" open={picked.size > 0}>
          <summary>Or pick groups</summary>
          <form method="get" action="/admin">
            <input type="hidden" name="range" value={range} />
            <fieldset className="check-list">
              {groups.map((g) => (
                <label key={g.id} className="check">
                  <input type="checkbox" name="groups" value={g.id} defaultChecked={picked.has(g.id)} /> {g.name}
                </label>
              ))}
            </fieldset>
            <button type="submit" className="button secondary">
              Show these groups
            </button>
          </form>
        </details>
      ) : null}
      <p className="muted small">
        Showing <strong>{segment.label}</strong>
        {segment.members !== null ? ` (${segment.members.size} ${segment.members.size === 1 ? "person" : "people"})` : ""}.
      </p>
    </div>
  );
}

function GroupChecks({ groups, checked }: { groups: readonly KudosGroup[]; checked: ReadonlySet<string> }) {
  return (
    <fieldset className="check-list">
      <legend>Anyone in any of these groups</legend>
      {groups.map((g) => (
        <label key={g.id} className="check">
          <input type="checkbox" name="groupIds" value={g.id} defaultChecked={checked.has(g.id)} /> {g.name}
        </label>
      ))}
    </fieldset>
  );
}

/** Saved segments: add, edit and delete (admins only; groups come from Admin > People > Groups). */
export function SegmentEditor({ segments, groups }: { segments: readonly AnalyticsSegment[]; groups: readonly KudosGroup[] }) {
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  return (
    <section className="card" id="segments">
      <h2>Segments</h2>
      <p className="muted small">
        A segment is anyone in any of some groups (<a href="/admin/people/groups">Admin &gt; People &gt; Groups</a>). People who left are left out
        unless you include them. Only admins see segments.
      </p>
      {groups.length === 0 ? <p className="notice">Make a group first, then build segments from groups.</p> : null}
      {segments.length > 0 ? (
        <ul className="segment-list">
          {segments.map((s) => (
            <li key={s.id}>
              <strong>{s.name}</strong>
              <span className="muted small">
                {" "}
                · {s.groupIds.map((id) => groupName.get(id) ?? "(deleted group)").join(", ")}
                {s.includeInactive ? " · includes people who left" : ""}
              </span>{" "}
              <a href={`/admin?segment=${encodeURIComponent(s.id)}`}>Show</a>
              <details>
                <summary>Edit</summary>
                <ActionForm action={saveSegmentAction} submitLabel="Save segment" className="settings-form">
                  <input type="hidden" name="segmentId" value={s.id} />
                  <label className="field">
                    <span>Name</span>
                    <input name="name" defaultValue={s.name} maxLength={60} required />
                  </label>
                  <GroupChecks groups={groups} checked={new Set(s.groupIds)} />
                  <label className="check">
                    <input type="checkbox" name="includeInactive" defaultChecked={s.includeInactive} /> Include people who left
                  </label>
                </ActionForm>
                <ActionForm action={deleteSegmentAction} submitLabel="Delete segment" variant="secondary" confirmText={`Delete the segment "${s.name}"? The groups stay.`}>
                  <input type="hidden" name="segmentId" value={s.id} />
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted empty">No segments yet.</p>
      )}
      {groups.length > 0 ? (
        <details>
          <summary>Add a segment</summary>
          <ActionForm action={saveSegmentAction} submitLabel="Add segment" className="settings-form" resetOnSuccess>
            <label className="field">
              <span>Name</span>
              <input name="name" maxLength={60} required placeholder="e.g. Customer teams" />
            </label>
            <GroupChecks groups={groups} checked={new Set()} />
            <label className="check">
              <input type="checkbox" name="includeInactive" /> Include people who left
            </label>
          </ActionForm>
        </details>
      ) : null}
    </section>
  );
}
