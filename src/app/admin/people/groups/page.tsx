import type { Metadata } from "next";
import { ActionForm } from "@/components/ActionForm";
import { PeopleChecklist } from "@/components/admin/PeopleChecklist";
import { PeopleTabs } from "@/components/admin/PeopleTabs";
import { requireAdminPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { pickablePeople } from "@/lib/groups/form";
import { deleteGroupAction, saveGroupAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Groups" };

/** Admin > People > Groups: named sets of teammates that challenges can be aimed at. Every admin. */
export default async function GroupsPage() {
  await requireAdminPage("/admin/people/groups");
  const store = await getUserStore();
  const [people, groups, challenges] = await Promise.all([store.listPeople(), store.listGroups(), store.listChallenges().catch(() => [])]);
  const pickable = pickablePeople(people);
  const byId = new Map(people.map((p) => [p.id, p]));
  const usedBy = (groupId: string) => challenges.filter((c) => c.groupIds.includes(groupId) && c.status !== "archived");

  return (
    <main>
      <h1>People</h1>
      <PeopleTabs current="groups" />
      <p className="muted">
        Groups are named sets of teammates, like a team, an office or a project. Challenges can be aimed at one or more groups. Only active teammates
        can be in a group (not guests or bots).
      </p>

      <section className="card">
        <h2>New group</h2>
        <ActionForm action={saveGroupAction} submitLabel="Add group" resetOnSuccess>
          <label className="field">
            <span>Name</span>
            <input name="name" required maxLength={60} placeholder="Customer success" />
          </label>
          <PeopleChecklist people={pickable} name="memberIds" checked={[]} legend="Members" />
        </ActionForm>
      </section>

      <section className="card">
        <h2>Groups ({groups.length})</h2>
        {groups.length === 0 ? (
          <p className="muted empty">No groups yet. Add one above.</p>
        ) : (
          <ul className="group-list">
            {groups.map((g) => {
              const members = g.memberIds.map((id) => byId.get(id)).filter((p) => p !== undefined);
              const used = usedBy(g.id);
              return (
                <li key={g.id} className="group-row">
                  <div>
                    <strong>{g.name}</strong>{" "}
                    <span className="muted small">
                      · {members.length} {members.length === 1 ? "person" : "people"}
                      {used.length > 0 ? ` · used by ${used.map((c) => c.title).join(", ")}` : ""}
                    </span>
                    <p className="muted small">{members.length ? members.map((p) => p.realName ?? p.displayName).join(", ") : "Nobody yet."}</p>
                  </div>
                  <details>
                    <summary className="small">Edit</summary>
                    <ActionForm action={saveGroupAction} submitLabel="Save group">
                      <input type="hidden" name="id" value={g.id} />
                      <label className="field">
                        <span>Name</span>
                        <input name="name" required maxLength={60} defaultValue={g.name} />
                      </label>
                      <PeopleChecklist people={pickable} name="memberIds" checked={g.memberIds} legend="Members" />
                    </ActionForm>
                    {used.length === 0 ? (
                      <ActionForm action={deleteGroupAction} submitLabel="Delete group" variant="secondary" confirmText={`Delete the group “${g.name}”? Its members stay in Kudos.`}>
                        <input type="hidden" name="id" value={g.id} />
                      </ActionForm>
                    ) : (
                      <p className="muted small">A challenge is aimed at this group, so it can&apos;t be deleted. Change or archive the challenge first.</p>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
