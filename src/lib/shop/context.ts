import "server-only";
import type { SessionUser } from "@/lib/auth/authorize";
import { isAdminUser, requireUserPage } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import type { KudosStore } from "@/lib/data/store";
import type { Person, PointsConfig } from "@/lib/domain/types";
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
  /** Points they can spend; null when the sign-in isn't matched to a teammate. */
  available: number | null;
}

/** Everything a signed-in page needs to know about points. */
export async function getShopContext(next: string): Promise<ShopContext> {
  const { user, store, me, isAdmin, config } = await loadShop(next, async () => null, false);
  return { user, store, me, isAdmin, config };
}

/**
 * getShopContext() for a store page, with what the page shows (`read`: its prizes) and their
 * balance, all read at the same time rather than one after another (each wait is a round trip to
 * the database). Nothing is read before the sign-in is checked.
 */
export async function getShopPage<T>(next: string, read: (store: KudosStore) => Promise<T>): Promise<ShopPage<T>> {
  return loadShop(next, read, true);
}

async function loadShop<T>(next: string, read: (store: KudosStore) => Promise<T>, withBalance: boolean): Promise<ShopPage<T>> {
  const user = await requireUserPage(next);
  const store = await getUserStore();
  const person = (user.email ? store.getPersonByEmail(user.email) : Promise.resolve(null)).then((p) => (p?.isActive ? p : null));
  const [me, config, isAdmin, data, available] = await Promise.all([
    person,
    store.getPointsConfig(),
    isAdminUser(user),
    read(store),
    withBalance ? person.then(async (p) => (p ? balanceOf(await store.listLedger({ personId: p.id }), p.id).available : null)) : Promise.resolve(null),
  ]);
  return { user, store, me, isAdmin, config, data, available };
}
