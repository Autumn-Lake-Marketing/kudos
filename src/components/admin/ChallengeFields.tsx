import { challengeDateFields } from "@/lib/challenges/form";
import { EVIDENCE_LABELS, MAX_CHALLENGE_DESCRIPTION, MAX_CHALLENGE_POINTS, MAX_CHALLENGE_TITLE, MAX_CLAIMS_PER_PERSON, MAX_EVIDENCE_PROMPT } from "@/lib/challenges/rules";
import type { Challenge, KudosGroup } from "@/lib/domain/types";

/**
 * The challenge editor's fields (inside an ActionForm). The points field is only there for super
 * admins and owners while points are on (anyone else's save keeps the saved points).
 */
export function ChallengeFields({ challenge, groups, showPoints, timeZone }: { challenge: Challenge | null; groups: readonly KudosGroup[]; showPoints: boolean; timeZone: string }) {
  const dates = challenge ? challengeDateFields(challenge, timeZone) : { startDate: "", endDate: "" };
  return (
    <>
      {challenge ? <input type="hidden" name="id" value={challenge.id} /> : null}
      <label className="field">
        <span>Title</span>
        <input name="title" required maxLength={MAX_CHALLENGE_TITLE} defaultValue={challenge?.title ?? ""} placeholder="e.g. 10,000 steps a day" />
      </label>
      <label className="field">
        <span>Description</span>
        <textarea name="description" rows={4} maxLength={MAX_CHALLENGE_DESCRIPTION} defaultValue={challenge?.description ?? ""} placeholder="What to do, and how to know you've done it." />
      </label>
      <div className="form-grid">
        <label className="field">
          <span>Starts</span>
          <input name="startDate" type="date" defaultValue={dates.startDate} />
          <span className="muted small">Empty = as soon as it&apos;s live.</span>
        </label>
        <label className="field">
          <span>Ends (last day)</span>
          <input name="endDate" type="date" defaultValue={dates.endDate} />
          <span className="muted small">Empty = until you end it.</span>
        </label>
        <label className="field">
          <span>Claims per person</span>
          <input name="maxClaimsPerPerson" type="number" min={1} max={MAX_CLAIMS_PER_PERSON} step={1} defaultValue={challenge?.maxClaimsPerPerson ?? 1} />
        </label>
        {showPoints ? (
          <label className="field">
            <span>Points when approved</span>
            <input name="points" type="number" min={0} max={MAX_CHALLENGE_POINTS} step={1} defaultValue={challenge?.points ?? 0} />
            <span className="muted small">0 = no points. Company-funded.</span>
          </label>
        ) : null}
      </div>
      <div className="form-grid">
        <label className="field">
          <span>Evidence</span>
          <select name="evidence" defaultValue={challenge?.evidence ?? "none"}>
            {(["none", "optional", "required"] as const).map((e) => (
              <option key={e} value={e}>
                {EVIDENCE_LABELS[e]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>What to send as evidence</span>
          <input name="evidencePrompt" maxLength={MAX_EVIDENCE_PROMPT} defaultValue={challenge?.evidencePrompt ?? ""} placeholder="e.g. A screenshot of your step count" />
        </label>
      </div>
      <fieldset className="field">
        <legend>Who it&apos;s for</legend>
        <label className="field inline">
          <input type="radio" name="audience" value="everyone" defaultChecked={(challenge?.audience ?? "everyone") === "everyone"} /> <span>Everyone</span>
        </label>
        <label className="field inline">
          <input type="radio" name="audience" value="groups" defaultChecked={challenge?.audience === "groups"} /> <span>Only these groups</span>
        </label>
        {groups.length === 0 ? (
          <p className="muted small">No groups yet. Add them in People → Groups.</p>
        ) : (
          <ul className="check-list">
            {groups.map((g) => (
              <li key={g.id}>
                <label>
                  <input type="checkbox" name="groupIds" value={g.id} defaultChecked={challenge?.groupIds.includes(g.id) ?? false} /> {g.name}{" "}
                  <span className="muted small">
                    ({g.memberIds.length} {g.memberIds.length === 1 ? "person" : "people"})
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <label className="field inline">
        <input type="checkbox" name="announce" defaultChecked={challenge?.announce ?? true} /> <span>Announce it in the kudos channel when it goes live, with a Submit a claim button</span>
      </label>
      <label className="field inline">
        <input type="checkbox" name="postCompletions" defaultChecked={challenge?.postCompletions ?? false} /> <span>Post “X completed this challenge” in the kudos channel when a claim is approved</span>
      </label>
    </>
  );
}
