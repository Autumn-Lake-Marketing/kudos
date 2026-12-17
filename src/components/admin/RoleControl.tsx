import { setRoleAction } from "@/app/admin/actions";
import { ActionForm } from "@/components/ActionForm";
import type { KudosRole, Person } from "@/lib/domain/types";
import { KUDOS_ROLES, ROLE_LABELS } from "@/lib/points/giving";

/**
 * What "OK" agrees to when changing someone's role from `current` to `role`. Kudos admin needs
 * their email in the directory (it's matched to their Slack sign-in), so without one it says so.
 */
export function roleConfirm(name: string, role: KudosRole, current: KudosRole, isMe: boolean, hasEmail = true): string {
  const noAdmin = " They have no email in the directory, so they won't get Kudos admin.";
  if (role === "super_admin") {
    return hasEmail
      ? `Make ${name} a super admin? They can give any number of points (no allowance or reset period), use Kudos admin, and change point limits, roles and the giving mode.`
      : `Make ${name} a super admin? They can give any number of points (no allowance or reset period).${noAdmin}`;
  }
  if (role === "rewards_manager") {
    if (isMe) return "Make yourself a rewards manager? You'll keep only Requests and the Order queue (no other Kudos admin) unless your email is on the admin allowlist.";
    const fromSuper = current === "super_admin" ? " They lose unlimited giving; their normal giving allowance applies again." : "";
    const fromAdmin = current === "admin" || current === "super_admin" ? " They lose the rest of Kudos admin." : "";
    return hasEmail
      ? `Make ${name} a rewards manager? They can handle reward requests and the Order queue (approve, decline, order, ship) and get request notifications. They give points like a member.${fromAdmin}${fromSuper}`
      : `Make ${name} a rewards manager? They give points like a member.${fromAdmin}${fromSuper} They have no email in the directory, so they won't get Requests or the Order queue.`;
  }
  if (role === "admin") {
    if (isMe) return "Make yourself an admin? You'll no longer be able to change point limits, roles or the giving mode unless your email is on the admin allowlist.";
    const fromSuper = current === "super_admin" ? " They lose unlimited giving and can no longer change point limits, roles or the giving mode." : "";
    return hasEmail
      ? `Make ${name} an admin? They can use Kudos admin and give points within their limit, in both giving modes.${fromSuper}`
      : `Make ${name} an admin? They give points within their limit, in both giving modes.${fromSuper}${noAdmin}`;
  }
  if (isMe) return "Make yourself a member? You'll lose admin access unless your email is on the admin allowlist.";
  const allowance = current === "super_admin" ? " Their normal giving allowance applies again." : "";
  if (current === "rewards_manager") return `Make ${name} a member? They lose Requests and the Order queue unless their email is on the admin allowlist.`;
  return `Make ${name} a member?${allowance} They lose Kudos admin unless their email is on the admin allowlist.`;
}

/**
 * The role picker for one person (Admin > People, super admins and owners only): Member / Rewards
 * manager / Admin / Super admin, then "Save role" and a confirm for a change. Only an active teammate (not a guest
 * or a bot) can be given a role; someone else who still has one can only be made a member.
 */
export function RoleControl({ person, role, isMe }: { person: Person; role: KudosRole; isMe: boolean }) {
  const eligible = person.isActive && !person.isGuest && !person.isBot;
  if (!eligible && role === "member") return null;
  const options = eligible ? KUDOS_ROLES : (["member", role] as const);
  const name = person.realName ?? person.displayName;
  const texts = Object.fromEntries(options.filter((r) => r !== role).map((r) => [r, roleConfirm(name, r, role, isMe, Boolean(person.email))]));
  return (
    <ActionForm action={setRoleAction} submitLabel="Save role" variant="secondary" className="inline-form role-form" confirmByField={{ name: "role", texts }}>
      <input type="hidden" name="personId" value={person.id} />
      <label className="field">
        <span>Role</span>
        <select name="role" defaultValue={role}>
          {options.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
    </ActionForm>
  );
}
