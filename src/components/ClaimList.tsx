import { ActionForm } from "@/components/ActionForm";
import type { ActionResult } from "@/app/admin/actions";
import { CLAIM_STATUS_LABELS } from "@/lib/challenges/rules";
import type { ChallengeClaim } from "@/lib/domain/types";
import { formatDate } from "@/lib/format";

/** Someone's own claims: status, when, the note, evidence (a link, or a short-lived file link), the reviewer's note, Withdraw while it waits. */
export function ClaimList({
  claims,
  titles,
  fileUrls,
  timeZone,
  pointsEnabled,
  withdraw,
}: {
  claims: readonly ChallengeClaim[];
  titles?: ReadonlyMap<string, string>;
  fileUrls: ReadonlyMap<string, string>;
  timeZone: string;
  pointsEnabled: boolean;
  withdraw: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
}) {
  return (
    <ul className="claim-list">
      {claims.map((x) => (
        <li key={x.id}>
          <p>
            {titles ? <strong>{titles.get(x.challengeId) ?? "A challenge"} </strong> : null}
            <span className={x.status === "approved" ? "pill ok" : x.status === "rejected" ? "pill warn" : "pill"}>{CLAIM_STATUS_LABELS[x.status]}</span>
            <span className="muted small">
              {" "}
              · sent {formatDate(x.createdAt, timeZone)}
              {pointsEnabled && x.points > 0 ? ` · ${x.points.toLocaleString("en-US")} points added` : ""}
            </span>
          </p>
          {x.note ? <p className="small pre-wrap">{x.note}</p> : null}
          {x.evidenceUrl ? (
            <p className="small">
              Evidence:{" "}
              <a href={x.evidenceUrl} rel="noopener noreferrer nofollow" target="_blank">
                {x.evidenceUrl}
              </a>
            </p>
          ) : null}
          {x.evidencePath ? (
            <p className="small">
              File: {fileUrls.get(x.id) ? <a href={fileUrls.get(x.id)} rel="noopener noreferrer" target="_blank">{x.evidenceName ?? "evidence"}</a> : x.evidenceName ?? "evidence"}
            </p>
          ) : null}
          {x.reviewNote ? <p className="small">{x.status === "rejected" ? "Why: " : "Note: "}{x.reviewNote}</p> : null}
          {x.status === "submitted" ? (
            <ActionForm action={withdraw} submitLabel="Withdraw" variant="secondary" confirmText="Withdraw this claim? You can send a new one while the challenge is open.">
              <input type="hidden" name="claimId" value={x.id} />
            </ActionForm>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
