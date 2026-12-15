import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { PeopleTabs } from "@/components/admin/PeopleTabs";
import { RoleControl } from "@/components/admin/RoleControl";
import { Avatar } from "@/components/Avatar";
import { normalizeEmail } from "@/lib/auth/allowlist";
import { canManageGiving } from "@/lib/auth/authorize";
import { requireAdminPage } from "@/lib/auth/guards";
import { formatBirthday, formatStartDate } from "@/lib/celebrations/dates";
import { CSV_TEMPLATE } from "@/lib/celebrations/import";
import { getUserStore } from "@/lib/data";
import type { KudosRole } from "@/lib/domain/types";
import { countedRole, isKudosRole, KUDOS_ROLES, ROLE_HELP, ROLE_LABELS } from "@/lib/points/giving";
import { importCelebrationsAction, savePersonDatesAction, syncSlackUsersAction } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "People" };

export default async function PeoplePage() {
  const admin = await requireAdminPage("/admin/people");
  const store = await getUserStore();
  const [people, celebrations, giving] = await Promise.all([store.listPeople(), store.listCelebrations(), store.listPersonGiving()]);
  // Saved roles (what the picker shows); a role counts only for an active teammate (countedRole()).
  const roles = new Map<string, KudosRole>(giving.flatMap((g) => (isKudosRole(g.role) && g.role !== "member" ? [[g.personId, g.role] as const] : [])));
  // Roles are changed only by super admins and owners; a regular admin sees no role controls at
  // all (no picker, legend or "only super admins" note), just the badges and the dates.
  const canChangeRoles = canManageGiving(admin);
  const myEmail = normalizeEmail(admin.email);
  const birthday = new Map(celebrations.filter((c) => c.kind === "birthday").map((c) => [c.personId, formatBirthday(c)]));
  const start = new Map(celebrations.filter((c) => c.kind === "work_anniversary").map((c) => [c.personId, formatStartDate(c)]));
  const visible = people.filter((p) => !p.isBot);

  return (
    <main>
      <h1>People</h1>
      <PeopleTabs current="team" />
      <div className="columns">
        <section className="card column">
          <h2>Slack user sync</h2>
          <p className="muted">
            Adds new Slack members, updates names and photos, and marks people who left as inactive. People also sync
            automatically when they join or change their profile.
          </p>
          <ActionForm action={syncSlackUsersAction} submitLabel="Sync Slack users now" variant="secondary" />
        </section>
        <section className="card column">
          <h2>Import birthdays &amp; work anniversaries</h2>
          <p className="muted">
            CSV with a header row: <code>email,birthday,work_start_date</code>. Birthday is <code>MM-DD</code> (month and day only: a
            birth year is refused), start date is <code>YYYY-MM-DD</code>. Empty cells leave dates unchanged. Rows with problems are
            listed so you can fix them.{" "}
            <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(CSV_TEMPLATE)}`} download="kudos-dates-template.csv">
              Download a template
            </a>
          </p>
          <ActionForm action={importCelebrationsAction} submitLabel="Import CSV">
            <input type="file" name="file" accept=".csv,text/csv" required />
          </ActionForm>
        </section>
      </div>

      <section className="card">
        <h2>Team ({visible.filter((p) => p.isActive).length} active)</h2>
        <p className="muted small">
          Birthdays are a month and a day only (never a year) and are celebrated on Feb 28 in years without a Feb 29. Leave a field empty to
          remove it. Teammates can set their own birthday and turn their posts off on their <a href="/me/celebrations">Celebrations</a> page.
        </p>
        {canChangeRoles ? (
          <ul className="muted small role-legend">
            {KUDOS_ROLES.map((r) => (
              <li key={r}>
                <strong>{ROLE_LABELS[r]}:</strong> {ROLE_HELP[r]}
              </li>
            ))}
          </ul>
        ) : null}
        {visible.length === 0 ? (
          <p className="muted empty">No people yet. Run the Slack user sync.</p>
        ) : (
          <ul className="people-list">
            {visible.map((p) => (
              <li key={p.id} className={p.isActive ? "person-row" : "person-row inactive"}>
                <div className="person-id">
                  <Avatar person={p} />
                  <div>
                    <strong>{p.realName ?? p.displayName}</strong>
                    {roles.get(p.id) === "super_admin" ? <span className="pill super-admin">Super admin</span> : null}
                    {roles.get(p.id) === "admin" ? <span className="pill admin">Admin</span> : null}
                    {roles.get(p.id) === "rewards_manager" ? <span className="pill rewards-manager">Rewards manager</span> : null}
                    {p.isActive ? null : <span className="pill">Inactive</span>}
                    <p className="muted small">
                      {p.email ?? "no email"} · {p.slackUserId ? `Slack ${p.slackUserId}` : "not linked to Slack"}
                    </p>
                    {canChangeRoles && roles.has(p.id) ? (
                      <p className="muted small">
                        {countedRole(p, { role: roles.get(p.id) }) !== "member" ? ROLE_HELP[roles.get(p.id)!] : "Has no effect while they're inactive or a guest."}
                      </p>
                    ) : null}
                  </div>
                </div>
                <ActionForm action={savePersonDatesAction} submitLabel="Save" variant="secondary" className="inline-form">
                  <input type="hidden" name="personId" value={p.id} />
                  <label className="field">
                    <span>Birthday (MM-DD)</span>
                    <input name="birthday" defaultValue={birthday.get(p.id) ?? ""} placeholder="03-14" pattern="\d{1,2}-\d{1,2}" title="Month and day only, e.g. 03-14 (no year)" />
                  </label>
                  <label className="field">
                    <span>Work start date</span>
                    <input name="workStartDate" type="date" defaultValue={start.get(p.id) ?? ""} />
                  </label>
                </ActionForm>
                {canChangeRoles ? (
                  <RoleControl person={p} role={roles.get(p.id) ?? "member"} isMe={Boolean(p.email && normalizeEmail(p.email) === myEmail)} />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
