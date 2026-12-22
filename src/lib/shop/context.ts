import "server-only";
import type { SessionUser } from "@/lib/auth/authorize";
import { isAdminUser, requireUserPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import type { Person, PointsConfig } from "@/lib/domain/types";
import { loadSidebar, type SidebarData } from "@/lib/nav/header";
import { balanceOf } from "@/lib/points/math";

export interface ShopContext {
  user: SessionUser;
  store: KudosStore;
  /** The signed-in teammate in the directory, if their email matches one. */
  me: Person | null;
  /** Allowlisted, or a super admin (the same check as the admin pages). */
  isAdmin: boolean;
  config: PointsConfig;
}

export interface ShopPage<T> extends ShopContext {
  /** What `read` returned (the page's prizes). */
  data: T;
  sidebar?: SidebarData;
  /** Points they can spend; null when the sign-in isn't matched to a teammate. */
  available: number | null;
}

/** Everything a signed-in page needs to know about points. */
export async function getShopContext(next: string): Promise<ShopContext> {
  const { user, store, me, isAdmin, config } = await loadShop(next, async () => null, false);
  return { user, store, me, isAdmin, config };
}

// Photo signing depends on which rewards are shown, but never on the balance. Let the page
// use the same in-flight configuration and role reads to start it as early as possible.
type ShopRead<T> = (store: KudosStore, pending: { config: Promise<PointsConfig>; isAdmin: Promise<boolean> }) => Promise<T>;

/**
 * getShopContext() for a store page, with what the page shows (`read`: its prizes) and their
 * balance, all read at the same time rather than one after another (each wait is a round trip to
 * the database). Nothing is read before the sign-in is checked.
 */
export async function getShopPage<T>(next: string, read: ShopRead<T>): Promise<ShopPage<T>> {
  return loadShop(next, read, true);
}

async function loadShop<T>(next: string, read: ShopRead<T>, withBalance: boolean): Promise<ShopPage<T>> {
  const user = await requireUserPage(next);
  const store = await getUserStore();
  const person = (user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null)).then((p) => (p?.isActive ? p : null));
  const pending = { config: store.getPointsConfig(), isAdmin: isAdminUser(user) };
  const [me, config, isAdmin, data, available, sidebar] = await Promise.all([
    person,
    pending.config,
    pending.isAdmin,
    read(store, pending),
    withBalance ? person.then(async (p) => (p ? balanceOf(await store.listLedger({ personId: p.id }), p.id).available : null)) : Promise.resolve(null),
    withBalance ? pending.isAdmin.then((admin) => loadSidebar(user.email, admin)) : undefined,
  ]);
  return { user, store, me, isAdmin, config, data, available, sidebar };
}
