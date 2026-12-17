import "server-only";
import type { SessionUser } from "@/lib/auth/authorize";
import { isAdminUser, requireUserPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import type { Person, PointsConfig } from "@/lib/domain/types";

export interface ShopContext {
  user: SessionUser;
  store: KudosStore;
  /** The signed-in teammate in the directory, if their email matches one. */
  me: Person | null;
  /** Allowlisted, or a super admin (the same check as the admin pages). */
  isAdmin: boolean;
  config: PointsConfig;
}

/** Everything a signed-in page needs to know about points. */
export async function getShopContext(next: string): Promise<ShopContext> {
  const user = await requireUserPage(next);
  const store = await getUserStore();
  const [me, config, isAdmin] = await Promise.all([
    user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null),
    store.getPointsConfig(),
    isAdminUser(user),
  ]);
  return { user, store, me: me?.isActive ? me : null, isAdmin, config };
}
