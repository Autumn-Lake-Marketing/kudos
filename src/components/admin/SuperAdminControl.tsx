import { setSuperAdminAction } from "@/app/admin/actions";
import { ActionForm } from "@/components/ActionForm";
import type { Person } from "@/lib/domain/types";

/**
 * What "OK" agrees to when turning someone's super admin flag on or off. Admin access needs their
 * email in the directory (it's matched to their Google sign-in), so without one it says so.
 */
export function superAdminConfirm(name: string, on: boolean, isMe: boolean, hasEmail = true): string {
  if (on && !hasEmail) {
    return `Make ${name} a super admin? They can give any number of points (no allowance or reset period). They have no email in the directory, so they won't get Kudos admin.`;
  }
  if (on) return `Make ${name} a super admin? They can give any number of points (no allowance or reset period) and use Kudos admin.`;
  if (isMe) return "Remove yourself as a super admin? You'll lose admin access unless your email is on the admin allowlist.";
  return `Remove ${name} as a super admin? Their normal giving allowance applies again, and they lose admin access unless their email is on the admin allowlist.`;
}

/** The Super admin switch for one person: "Make super admin" / "Remove super admin", after a confirm. */
export function SuperAdminControl({ person, on, isMe }: { person: Person; on: boolean; isMe: boolean }) {
  const eligible = person.isActive && !person.isGuest && !person.isBot;
  // Only active teammates can be made one; a flag that's on can always be turned off.
  if (!on && !eligible) return null;
  const name = person.realName ?? person.displayName;
  return (
    <ActionForm
      action={setSuperAdminAction}
      submitLabel={on ? "Remove super admin" : "Make super admin"}
      variant="secondary"
      className="super-admin-form"
      confirmText={superAdminConfirm(name, !on, isMe, Boolean(person.email))}
    >
      <input type="hidden" name="personId" value={person.id} />
      <input type="hidden" name="superAdmin" value={on ? "off" : "on"} />
    </ActionForm>
  );
}
