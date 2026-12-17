import { PeopleChecklist } from "@/components/admin/PeopleChecklist";
import { AWARD_PERIOD_LABELS, AWARD_PERIODS, MAX_AWARD_BUDGET, MAX_AWARD_DESCRIPTION, MAX_AWARD_NAME, MAX_AWARD_POINTS } from "@/lib/awards/rules";
import type { Award, Person } from "@/lib/domain/types";

/**
 * The award editor's fields (inside an ActionForm; super admins and owners only). With points off
 * there's no points field (the saved points are kept and nothing is paid).
 */
export function AwardFields({ award, people, pointsEnabled }: { award: Award | null; people: readonly Person[]; pointsEnabled: boolean }) {
  return (
    <>
      {award ? <input type="hidden" name="id" value={award.id} /> : null}
      <div className="form-grid">
        <label className="field">
          <span>Name</span>
          <input name="name" required maxLength={MAX_AWARD_NAME} defaultValue={award?.name ?? ""} placeholder="e.g. Culture Champion" />
        </label>
        <label className="field">
          <span>Emoji</span>
          <input name="emoji" maxLength={40} defaultValue={award?.emoji ?? ""} placeholder=":trophy:" />
          <span className="muted small">A Slack emoji code like :trophy: or an emoji. Empty = 🏆.</span>
        </label>
      </div>
      <label className="field">
        <span>What it&apos;s for</span>
        <textarea name="description" rows={3} maxLength={MAX_AWARD_DESCRIPTION} defaultValue={award?.description ?? ""} placeholder="Shown with the award in Slack and on the site." />
      </label>
      <div className="form-grid">
        {pointsEnabled ? (
          <label className="field">
            <span>Points each time</span>
            <input name="points" type="number" min={0} max={MAX_AWARD_POINTS} step={1} defaultValue={award?.points ?? 0} />
            <span className="muted small">0 = recognition only. Company-funded: it doesn&apos;t use the giver&apos;s allowance.</span>
          </label>
        ) : null}
        <label className="field">
          <span>Limit per period</span>
          <input name="budgetCount" type="number" min={1} max={MAX_AWARD_BUDGET} step={1} defaultValue={award?.budgetCount ?? ""} placeholder="No limit" />
          <span className="muted small">How many can be given each period. Empty = no limit.</span>
        </label>
        <label className="field">
          <span>Limit resets</span>
          <select name="period" defaultValue={award?.period ?? "quarterly"}>
            {AWARD_PERIODS.map((p) => (
              <option key={p} value={p}>
                {AWARD_PERIOD_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field inline">
        <input type="checkbox" name="active" defaultChecked={award?.active ?? true} /> <span>Can be given now</span>
      </label>
      <PeopleChecklist
        people={people}
        name="giverIds"
        checked={award?.giverIds ?? []}
        legend="Who else can give it"
        hint="Admins and super admins can always give every award. Tick anyone else who should be able to give this one."
      />
    </>
  );
}
