// One-off: set pb_episodes.tract for outages recorded before tracts existed.
import { pool, q, migrate } from '../src/db.ts';
import { tractAt } from '../src/lib/tracts.ts';
await migrate();
const rows = await q<{ id: number; lat: number; lng: number }>('SELECT id, lat, lng FROM pb_episodes WHERE tract IS NULL');
const by = new Map<string, number[]>();
for (const r of rows) { const t = tractAt([r.lat, r.lng])?.id; if (t) (by.get(t) ?? by.set(t, []).get(t)!).push(r.id); }
for (const [t, ids] of by) await q('UPDATE pb_episodes SET tract=$1 WHERE id = ANY($2)', [t, ids]);
console.log(`tagged ${[...by.values()].reduce((a, b) => a + b.length, 0)} of ${rows.length}`);
await pool.end();
