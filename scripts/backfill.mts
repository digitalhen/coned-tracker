// One-off: rebuild ConEd outage episodes from the old tracker's tables (snapshots, outages).
// Run with the live poller stopped. Usage: npx tsx --env-file=.env scripts/backfill.ts [--force]
import { pool, q, migrate } from '../src/db.ts';
import { EpisodeTracker, pointKey, type Point } from '../src/ingest/episodes.ts';
import { conedCrew } from '../src/ingest/coned.ts';
import { parseEtr } from '../src/ingest/fetch.ts';
import { saveEpisodes } from '../src/ingest/store.ts';

await migrate();
const force = process.argv.includes('--force');
const have = await q(`SELECT count(*)::int n FROM pb_episodes WHERE utility='coned'`);
if (have[0].n > 0) {
  if (!force) { console.error(`pb_episodes already has ${have[0].n} ConEd rows; pass --force to rebuild them`); process.exit(1); }
  await q(`DELETE FROM pb_episodes WHERE utility='coned'`);
  await q(`DELETE FROM pb_snapshots WHERE utility='coned' AND source='backfill'`);
}
const live = await q(`SELECT min(generated_at) t FROM pb_snapshots WHERE utility='coned' AND source='live'`);
const until: Date | null = live[0].t;
if (until) console.log('stopping before the first live snapshot', until.toISOString());

const snaps = await q<{ id: number; directory: string; timestamp: Date; total_customers_affected: number; total_customers_served: number; total_outages: number; page_mode: string }>(
  `SELECT id, directory, timestamp, total_customers_affected, total_customers_served, total_outages, page_mode FROM snapshots
   WHERE ($1::timestamptz IS NULL OR timestamp < $1) ORDER BY timestamp`, [until]);
console.log('old snapshots', snaps.length);

const tracker = new EpisodeTracker('coned', [], true);
const all = new Map<object, any>();
const CHUNK = 1000;
let points = 0;
for (let i = 0; i < snaps.length; i += CHUNK) {
  const chunk = snaps.slice(i, i + CHUNK);
  const rows = await q(`SELECT snapshot_id, customers_affected, cause, reported_problem, crew_status, etr, latitude, longitude, polygon_encoded
    FROM outages WHERE snapshot_id = ANY($1) AND NOT is_cluster AND latitude IS NOT NULL`, [chunk.map((s) => s.id)]);
  const by = new Map<number, Point[]>();
  for (const r of rows) {
    const p: Point = {
      key: pointKey('coned', r.latitude, r.longitude), incidentId: null, lat: r.latitude, lng: r.longitude, area: r.polygon_encoded,
      cust: r.customers_affected ?? 0, cause: r.cause, problem: r.reported_problem, crew: conedCrew(r.crew_status), etr: parseEtr(r.etr), start: null,
    };
    (by.get(r.snapshot_id) ?? by.set(r.snapshot_id, []).get(r.snapshot_id)!).push(p);
  }
  for (const s of chunk) {
    const pts = by.get(s.id) ?? [];
    points += pts.length;
    const res = tracker.apply({ utility: 'coned', directory: s.directory, at: s.timestamp, points: pts });
    for (const e of res.opened) all.set(e, e);
  }
  process.stdout.write(`\r${Math.min(i + CHUNK, snaps.length)}/${snaps.length} snapshots, ${points} points, ${all.size} episodes`);
}
console.log();

// Snapshots, in bulk.
for (let i = 0; i < snaps.length; i += 2000) {
  const b = snaps.slice(i, i + 2000);
  const vals: unknown[] = [];
  const rows = b.map((s, j) => { vals.push('coned', s.directory, s.timestamp, s.total_customers_affected ?? 0, s.total_customers_served, s.total_outages, s.page_mode, 'backfill'); const k = j * 8; return `($${k + 1},$${k + 2},$${k + 3},$${k + 4},$${k + 5},$${k + 6},$${k + 7},$${k + 8})`; });
  await q(`INSERT INTO pb_snapshots (utility, directory, generated_at, cust_out, cust_served, n_outages, mode, source) VALUES ${rows.join(',')} ON CONFLICT DO NOTHING`, vals);
}
const eps = [...all.values()];
await saveEpisodes(pool, eps);
const open = eps.filter((e) => !e.ended_at).length;
console.log(`saved ${eps.length} episodes (${open} still open), ${snaps.length} snapshots`);
await pool.end();
