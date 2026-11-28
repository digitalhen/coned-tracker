// Writes feed updates and episodes to Postgres.
import type pg from 'pg';
import { pool, q } from '../db.ts';
import { COLUMNS, fromRow, rowValues, type Episode, type Utility } from './episodes.ts';
import type { FeedUpdate } from './coned.ts';

export async function loadOpenEpisodes(utility: Utility): Promise<Episode[]> {
  const rows = await q(`SELECT * FROM pb_episodes WHERE utility=$1 AND ended_at IS NULL`, [utility]);
  return rows.map(fromRow);
}

export async function snapshotExists(utility: Utility, directory: string): Promise<boolean> {
  return (await q('SELECT 1 FROM pb_snapshots WHERE utility=$1 AND directory=$2', [utility, directory])).length > 0;
}

export async function insertSnapshot(c: pg.PoolClient, utility: Utility, u: FeedUpdate, source = 'live'): Promise<number> {
  const r = await c.query(
    `INSERT INTO pb_snapshots (utility, directory, generated_at, cust_out, cust_served, n_outages, mode, n_points, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (utility, directory) DO NOTHING RETURNING id`,
    [utility, u.directory, u.generatedAt, u.custOut, u.custServed, u.nOutages, u.mode, u.points.length, source]);
  return r.rows[0]?.id;
}

export async function insertDetails(c: pg.PoolClient, snapshotId: number, utility: Utility, u: FeedUpdate) {
  if (u.clusters.length) {
    const vals: unknown[] = [];
    const rows = u.clusters.map((k, i) => { vals.push(snapshotId, k.lat, k.lng, k.cust, k.nOut, k.etr); const b = i * 6; return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6})`; });
    await c.query(`INSERT INTO pb_clusters (snapshot_id, lat, lng, cust, n_out, etr) VALUES ${rows.join(',')}`, vals);
  }
  const out = u.areas.filter((a) => a.custOut > 0);
  if (out.length) {
    const vals: unknown[] = [];
    const rows = out.map((a, i) => { vals.push(snapshotId, a.key, a.custOut, a.nOutages, a.etr); const b = i * 5; return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`; });
    await c.query(`INSERT INTO pb_area_reports (snapshot_id, area_key, cust_out, n_outages, etr) VALUES ${rows.join(',')} ON CONFLICT DO NOTHING`, vals);
  }
  for (const a of u.areas) {
    await c.query(
      `INSERT INTO pb_areas (area_key, utility, name, parent, depth, cust_served, updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())
       ON CONFLICT (area_key) DO UPDATE SET cust_served=COALESCE(EXCLUDED.cust_served, pb_areas.cust_served), updated_at=now()`,
      [a.key, utility, a.name, a.parent, a.depth, a.custServed]);
  }
}

const insertSql = (n: number) => {
  const cols = COLUMNS.length;
  const rows = Array.from({ length: n }, (_, i) => `(${COLUMNS.map((_, j) => `$${i * cols + j + 1}`).join(',')})`);
  return `INSERT INTO pb_episodes (${COLUMNS.join(',')}) VALUES ${rows.join(',')} RETURNING id`;
};

export async function saveEpisodes(c: pg.PoolClient | typeof pool, eps: Episode[]) {
  const fresh = eps.filter((e) => !e.id);
  for (let i = 0; i < fresh.length; i += 500) {
    const batch = fresh.slice(i, i + 500);
    const r = await c.query(insertSql(batch.length), batch.flatMap(rowValues));
    r.rows.forEach((row: any, j: number) => { batch[j].id = row.id; batch[j].dirty = false; });
  }
  const set = COLUMNS.map((col, j) => `${col}=$${j + 2}`).join(',');
  for (const e of eps) {
    if (!e.id || !e.dirty) continue;
    await c.query(`UPDATE pb_episodes SET ${set} WHERE id=$1`, [e.id, ...rowValues(e)]);
    e.dirty = false;
  }
}
