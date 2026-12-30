import type { PGlite } from "@electric-sql/pglite";

/**
 * The first 30 starter gifts as they are on staging: an admin imported their photos (two each here, in the
 * private bucket) and published them. A fresh database has them as drafts with a placeholder, because
 * those photos are never in the repo. For databases stopped before the Dec 30 catalog migrations.
 */
export async function publishFirstShelf(db: PGlite): Promise<void> {
  await db.exec(`
    create temporary table first_shelf as select prize_id, seed_key from public.prize_sourcing where seed_key is not null and last_checked_at < '2026-12-01';
    delete from public.prize_images i using first_shelf s where s.prize_id = i.prize_id;
    insert into public.prize_images (prize_id, storage_path, alt, sort_order)
      select s.prize_id, 'prizes/' || s.prize_id || '/' || s.seed_key || '-0' || n || '.jpg', z.name || ', photo ' || n, n - 1
      from first_shelf s join public.prizes z on z.id = s.prize_id, generate_series(1, 2) n;
    update public.prizes z set is_published = true from first_shelf s where s.prize_id = z.id;
    drop table first_shelf;`);
}
