// Polls both utilities every minute and stores each new map update once.
import { EventEmitter } from 'node:events';
import { config } from '../config.ts';
import { pool } from '../db.ts';
import { conedDirectory, fetchConed, type FeedUpdate } from './coned.ts';
import { fetchPseg, psegState } from './pseg.ts';
import { EpisodeTracker, type ApplyResult, type Utility } from './episodes.ts';
import { insertDetails, insertSnapshot, loadOpenEpisodes, saveEpisodes, snapshotExists } from './store.ts';

export const bus = new EventEmitter();
export type UpdateEvent = { utility: Utility; update: FeedUpdate; result: ApplyResult; snapshotId: number };

const trackers = new Map<Utility, EpisodeTracker>();
const lastDir = new Map<Utility, string>();
export const health: Record<string, { ok: boolean; at: string; error?: string; directory?: string }> = {};

async function tracker(u: Utility): Promise<EpisodeTracker> {
  let t = trackers.get(u);
  if (!t) {
    // The very first update for a utility holds outages that began before tracking did.
    const first = (await pool.query('SELECT 1 FROM pb_snapshots WHERE utility=$1 LIMIT 1', [u])).rowCount === 0;
    t = new EpisodeTracker(u, await loadOpenEpisodes(u), first);
    trackers.set(u, t);
  }
  return t;
}

async function ingest(utility: Utility, directory: string, load: () => Promise<FeedUpdate>) {
  if (lastDir.get(utility) === directory) return;
  if (await snapshotExists(utility, directory)) { lastDir.set(utility, directory); return; }
  const update = await load();
  const t = await tracker(utility);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const snapshotId = await insertSnapshot(client, utility, update);
    if (!snapshotId) { await client.query('ROLLBACK'); lastDir.set(utility, directory); return; }
    await insertDetails(client, snapshotId, utility, update);
    const result = t.apply({ utility, directory, at: update.generatedAt, points: update.points });
    await saveEpisodes(client, [...result.opened, ...result.changed, ...result.closed]);
    await client.query('COMMIT');
    lastDir.set(utility, directory);
    console.log(`[poll] ${utility} ${directory}: ${update.custOut} out, ${update.points.length} points, +${result.opened.length} -${result.closed.length}`);
    bus.emit('update', { utility, update, result, snapshotId } satisfies UpdateEvent);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    trackers.delete(utility); // reload from the database next time so memory matches what was stored
    throw e;
  } finally {
    client.release();
  }
}

async function pollOne(utility: Utility) {
  try {
    if (utility === 'coned') {
      const dir = await conedDirectory();
      await ingest('coned', dir, () => fetchConed(dir));
      health.coned = { ok: true, at: new Date().toISOString(), directory: dir };
    } else {
      const st = await psegState();
      await ingest('pseg', st.directory, () => fetchPseg(st));
      health.pseg = { ok: true, at: new Date().toISOString(), directory: st.directory };
    }
  } catch (e) {
    health[utility] = { ok: false, at: new Date().toISOString(), error: (e as Error).message };
    console.error(`[poll] ${utility} failed:`, (e as Error).message);
  }
}

let running = false;
export async function pollAll() {
  if (running) return;
  running = true;
  try { await Promise.all([pollOne('coned'), pollOne('pseg')]); } finally { running = false; }
}

export function startPoller() {
  console.log(`[poll] every ${config.pollMs / 1000}s`);
  pollAll();
  setInterval(pollAll, config.pollMs);
}
