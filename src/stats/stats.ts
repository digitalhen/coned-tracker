// Everything the pages show, computed from pb_* tables and cached briefly.
import { q } from '../db.ts';
import { cellCenter, decodePolyline, distanceM, distanceToRingsM, type LatLng } from '../lib/geo.ts';
import { DISTRICTS, findDistrict, type LayerKey } from '../lib/districts.ts';
import { nyDayKey, nyParts } from '../lib/time.ts';

// Restoration is somewhere between the last update an outage was on the map and the first it was gone.
export const FIN = `(last_seen + (ended_at - last_seen) / 2)`;
const DONE = `ended_at IS NOT NULL AND NOT censored`;

const cache = new Map<string, { at: number; v: any }>();
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { at: Date.now(), v });
  return v;
}
export function bust(prefix = '') { for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k); }

export const UTILITY_NAME: Record<string, string> = { coned: 'Con Edison', pseg: 'PSEG Long Island' };

// ---------- live ----------

export type LiveOutage = {
  id: number; utility: string; lat: number; lng: number; area: string | null; cust: number; crew: string | null; etr: Date | null;
  first_seen: Date; cause: string | null; problem: string | null; region: string; cb: string | null; council: string | null; town: string | null; censored: boolean;
};
export type Live = {
  at: Date; utilities: { utility: string; name: string; generated_at: Date; cust_out: number; cust_served: number; n_outages: number; mode: string; stale: boolean }[];
  custOut: number; custServed: number; nOutages: number; storm: boolean;
  outages: LiveOutage[]; clusters: { utility: string; lat: number; lng: number; cust: number; n_out: number | null }[];
  regions: { region: string; out: number; served: number | null; outages: number; etr: Date | null; utility: string }[];
};

export async function live(): Promise<Live> {
  return cached('live', 20_000, async () => {
    const snaps = await q(`SELECT DISTINCT ON (utility) id, utility, generated_at, cust_out, cust_served, n_outages, mode, directory FROM pb_snapshots ORDER BY utility, generated_at DESC`);
    const outages = await q<LiveOutage>(`SELECT id, utility, lat, lng, area, cust_now cust, crew, etr_now etr, first_seen, cause, problem, region, cb, council, town, censored
      FROM pb_episodes e WHERE ended_at IS NULL AND missing_since IS NULL
      AND last_dir = (SELECT directory FROM pb_snapshots s WHERE s.utility=e.utility ORDER BY generated_at DESC LIMIT 1) ORDER BY cust_now DESC`);
    const clusters = await q(`SELECT s.utility, c.lat, c.lng, c.cust, c.n_out FROM pb_clusters c JOIN pb_snapshots s ON s.id=c.snapshot_id WHERE c.snapshot_id = ANY($1)`, [snaps.map((s) => s.id)]);
    const now = Date.now();
    const utilities = snaps.map((s) => ({ ...s, name: UTILITY_NAME[s.utility], stale: now - s.generated_at.getTime() > 90 * 60_000 }));
    const areaRows = await q(`SELECT a.area_key, a.name, a.utility, a.cust_served, r.cust_out, r.n_outages, r.etr FROM pb_areas a
      LEFT JOIN pb_area_reports r ON r.area_key=a.area_key AND r.snapshot_id = ANY($1) WHERE a.depth=1`, [snaps.map((s) => s.id)]);
    const regions = areaRows.map((r) => ({
      region: regionName(r.area_key, r.name), out: r.cust_out ?? 0, served: r.cust_served, outages: r.n_outages ?? 0, etr: r.etr, utility: r.utility,
    }));
    // PSEG doesn't count outages per county; count from points.
    for (const r of regions) if (r.utility === 'pseg') r.outages = outages.filter((o) => o.utility === 'pseg' && (o.region === r.region || (/rockaway/i.test(r.region) && o.region === 'Queens'))).length;
    const order = ['Manhattan', 'Bronx', 'Brooklyn', 'Queens', 'Staten Island', 'Westchester', 'Nassau', 'Suffolk'];
    regions.sort((a, b) => (order.indexOf(a.region) + 99 * +(order.indexOf(a.region) < 0)) - (order.indexOf(b.region) + 99 * +(order.indexOf(b.region) < 0)));
    return {
      at: new Date(Math.max(...utilities.map((u) => u.generated_at.getTime()), 0)),
      utilities,
      custOut: utilities.reduce((a, u) => a + u.cust_out, 0),
      custServed: utilities.reduce((a, u) => a + (u.cust_served ?? 0), 0),
      nOutages: utilities.reduce((a, u) => a + (u.n_outages ?? 0), 0),
      storm: utilities.some((u) => u.mode && u.mode !== 'BLUESKY'),
      outages, clusters, regions,
    };
  });
}

function regionName(key: string, name: string): string {
  const n = name.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
  if (key.startsWith('pseg:') && /queens|rockaway/i.test(n)) return 'Rockaways';
  return n === 'Westchester County' ? 'Westchester' : n;
}

// ---------- usual level and recent history ----------

/** Median customers out for each hour of the week over the last 90 days, for one utility. */
export async function usualByHourOfWeek(utility = 'coned'): Promise<number[]> {
  return cached(`usual:${utility}`, 30 * 60_000, async () => {
    const rows = await q(`
      WITH t AS (
        SELECT date_trunc('hour', generated_at AT TIME ZONE 'America/New_York') hr, avg(cust_out) v
        FROM pb_snapshots WHERE utility = $1 AND generated_at > now() - interval '90 days' GROUP BY 1)
      SELECT extract(isodow FROM hr)::int AS dow, extract(hour FROM hr)::int AS hour, percentile_cont(0.5) WITHIN GROUP (ORDER BY v) med
      FROM t GROUP BY 1, 2`, [utility]);
    const out = new Array(7 * 24).fill(0);
    for (const r of rows) out[(r.dow - 1) * 24 + r.hour] = Math.round(r.med);
    return out;
  });
}

export function hourOfWeek(d: Date): number {
  const p = nyParts(d);
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.wd);
  return dow * 24 + p.h;
}

/** Hourly peak customers out over the last `hours`, with the usual level for each hour. */
export async function recentHours(utility = 'coned', hours = 48): Promise<{ t: Date; v: number; usual: number }[]> {
  return cached(`recent:${utility}:${hours}`, 5 * 60_000, async () => {
    const rows = await q(`SELECT date_trunc('hour', generated_at) t, max(cust_out)::int v FROM pb_snapshots
      WHERE utility = $1 AND generated_at > now() - make_interval(hours => $2) GROUP BY 1 ORDER BY 1`, [utility, hours]);
    const usual = await usualByHourOfWeek(utility);
    return rows.map((r) => ({ t: r.t, v: r.v, usual: usual[hourOfWeek(r.t)] }));
  });
}

export async function biggestDays(limit = 5) {
  return cached(`bigdays:${limit}`, 30 * 60_000, async () => {
    const rows = await q(`
      WITH h AS (SELECT date_trunc('hour', generated_at) hr, utility, max(cust_out) v FROM pb_snapshots GROUP BY 1, 2),
      t AS (SELECT hr, sum(v) v FROM h GROUP BY hr)
      SELECT (hr AT TIME ZONE 'America/New_York')::date d, max(v)::int peak, (array_agg(hr ORDER BY v DESC))[1] peak_at
      FROM t GROUP BY 1 ORDER BY peak DESC LIMIT 40`);
    // Keep the top day of each multi-day event.
    const out: { d: string; peak: number; peak_at: Date; days: number }[] = [];
    for (const r of rows) {
      const near = out.find((o) => Math.abs(Date.parse(o.d) - Date.parse(r.d)) <= 2 * 86_400_000);
      if (near) { near.days++; continue; }
      out.push({ ...r, days: 1 });
      if (out.length >= limit) break;
    }
    return out;
  });
}

export async function dayOutages(day: string) {
  return q(`SELECT count(*)::int n, sum(cust_peak)::int cust FROM pb_episodes WHERE (first_seen AT TIME ZONE 'America/New_York')::date = $1::date`, [day]);
}

// ---------- history and odds ----------

export type Durations = { all: Float64Array; afterArrival: Float64Array; withEtr: { fin: number; etr: number; first: number }[] };

/** Sorted restore times (hours) from every finished outage, used for odds. */
export async function durations(utility = 'all'): Promise<Durations> {
  return cached(`dur:${utility}`, 15 * 60_000, async () => {
    const rows = await q(`SELECT extract(epoch FROM ${FIN} - first_seen)/3600 d, extract(epoch FROM ${FIN} - t_arrived)/3600 a,
      extract(epoch FROM etr_first - first_seen)/3600 etr FROM pb_episodes WHERE ${DONE} AND ($1 = 'all' OR utility = $1)`, [utility]);
    const all = Float64Array.from(rows.map((r) => r.d)).sort();
    const afterArrival = Float64Array.from(rows.filter((r) => r.a != null && r.a >= 0).map((r) => r.a)).sort();
    const withEtr = rows.filter((r) => r.etr != null).map((r) => ({ fin: r.d, etr: r.etr, first: 0 }));
    return { all, afterArrival, withEtr };
  });
}

function cdf(sorted: Float64Array, x: number): number {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] <= x) lo = m + 1; else hi = m; }
  return sorted.length ? lo / sorted.length : 0;
}
export function quantile(sorted: Float64Array, p: number): number {
  if (!sorted.length) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}
/** P(back within `x` more hours | already out `e` hours). */
export function pBy(sorted: Float64Array, e: number, x: number): number {
  const fe = cdf(sorted, e);
  if (fe >= 1) return 1;
  return Math.max(0, Math.min(1, (cdf(sorted, e + x) - fe) / (1 - fe)));
}
/** The remaining time by which a share `p` of outages like this are fixed. */
export function remainingQuantile(sorted: Float64Array, e: number, p: number): number {
  const fe = cdf(sorted, e);
  return quantile(sorted, fe + p * (1 - fe)) - e;
}

export async function headline() {
  return cached('headline', 15 * 60_000, async () => {
    const r = (await q(`SELECT count(*)::int n, min(first_seen) since,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)) med,
      percentile_cont(0.8) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)) p80,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - t_arrived)) FILTER (WHERE t_arrived IS NOT NULL) arr_med,
      percentile_cont(0.8) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - t_arrived)) FILTER (WHERE t_arrived IS NOT NULL) arr_p80,
      avg((${FIN} <= etr_first)::int) FILTER (WHERE etr_first IS NOT NULL) etr_met,
      count(*) FILTER (WHERE etr_first IS NOT NULL)::int n_etr,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM etr_first - ${FIN})) FILTER (WHERE etr_first IS NOT NULL) etr_margin
      FROM pb_episodes WHERE ${DONE}`))[0];
    return { ...r, med: r.med * 1000, p80: r.p80 * 1000, arr_med: r.arr_med * 1000, arr_p80: r.arr_p80 * 1000, etr_margin: r.etr_margin * 1000 };
  });
}

// ---------- address lookup ----------

export type AtAddress = {
  here: (LiveOutage & { distance: number })[];
  nearby: (LiveOutage & { distance: number })[];
  recent: any | null;     // an outage at this place that ended in the last 12 hours
  past: { n: number; med: number | null; since: Date | null };
};

export async function atAddress(pt: LatLng): Promise<AtAddress> {
  const L = await live();
  const here: AtAddress['here'] = [], nearby: AtAddress['nearby'] = [];
  for (const o of L.outages) {
    const d = o.area ? distanceToRingsM(pt, [decodePolyline(o.area)]) : distanceM(pt, [o.lat, o.lng]);
    const dp = distanceM(pt, [o.lat, o.lng]);
    const dist = Math.min(d, dp);
    if ((o.area && d === 0) || dist <= 120) here.push({ ...o, distance: dist });
    else if (dist <= 805) nearby.push({ ...o, distance: dist });
  }
  nearby.sort((a, b) => a.distance - b.distance);
  // Rough box query, then exact distance.
  const dLat = 0.0011, dLng = 0.0014;
  const past = await q(`SELECT id, lat, lng, area, first_seen, last_seen, ended_at, cust_peak, etr_first, etr_now, cb, utility, ${FIN} fin
    FROM pb_episodes WHERE lat BETWEEN $1 AND $2 AND lng BETWEEN $3 AND $4 ORDER BY first_seen DESC`, [pt[0] - dLat, pt[0] + dLat, pt[1] - dLng, pt[1] + dLng]);
  const close = past.filter((e) => distanceM(pt, [e.lat, e.lng]) <= 120);
  const done = close.filter((e) => e.ended_at);
  const recent = done.find((e) => Date.now() - e.ended_at.getTime() < 12 * 3600_000 && !here.some((h) => h.id === e.id)) ?? null;
  const durs = done.map((e) => e.fin.getTime() - e.first_seen.getTime()).sort((a, b) => a - b);
  const since = (await q(`SELECT min(generated_at) t FROM pb_snapshots`))[0]?.t ?? null;
  return { here, nearby, recent, past: { n: close.length, med: durs.length ? durs[Math.floor(durs.length / 2)] : null, since } };
}

export async function episode(id: number) {
  return (await q(`SELECT *, ${FIN} fin FROM pb_episodes WHERE id=$1`, [id]))[0];
}

// ---------- hotspots and districts ----------

export async function hotspots(limit = 300) {
  return cached(`hot:${limit}`, 30 * 60_000, async () => {
    const rows = await q(`SELECT cell, count(*)::int n, count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date)::int days,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)) FILTER (WHERE ended_at IS NOT NULL) med,
      sum(cust_peak)::int cust, max(first_seen) last, mode() WITHIN GROUP (ORDER BY cb) cb, mode() WITHIN GROUP (ORDER BY council) council,
      mode() WITHIN GROUP (ORDER BY town) town, mode() WITHIN GROUP (ORDER BY region) region, mode() WITHIN GROUP (ORDER BY utility) utility,
      avg(lat) lat, avg(lng) lng
      FROM pb_episodes GROUP BY cell HAVING count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date) >= 3
      ORDER BY days DESC, n DESC LIMIT $1`, [limit]);
    return rows.map((r) => ({ ...r, med: r.med == null ? null : r.med * 1000, center: cellCenter(r.cell) }));
  });
}

export async function totals() {
  return cached('totals', 30 * 60_000, async () => (await q(`SELECT count(*)::int n, count(DISTINCT cell)::int cells, min(first_seen) since,
    count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date)::int days FROM pb_episodes`))[0]);
}

const COL: Record<LayerKey, string> = { cb: 'cb', council: 'council', assembly: 'assembly', senate: 'senate', congress: 'congress', wclegis: 'wclegis', town: 'town' };

export async function districtTable(layer: LayerKey) {
  return cached(`dt:${layer}`, 30 * 60_000, async () => {
    const col = COL[layer];
    const rows = await q(`SELECT ${col} id, count(*)::int n, count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date)::int days,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)) FILTER (WHERE ${DONE}) med,
      count(*) FILTER (WHERE ${DONE} AND ${FIN} - first_seen > interval '6 hours')::int long6,
      (sum(cust_peak * extract(epoch FROM coalesce(${FIN}, now()) - first_seen)) / 3600)::bigint cust_hours,
      sum(cust_peak)::bigint cust
      FROM pb_episodes WHERE ${col} IS NOT NULL GROUP BY 1 ORDER BY n DESC`);
    return rows.map((r, i) => {
      const d = findDistrict(layer, r.id);
      return { ...r, rank: i + 1, med: r.med * 1000, name: d?.name ?? r.id, label: d?.label ?? r.id };
    });
  });
}

export async function districtCard(layer: LayerKey, id: string) {
  return cached(`dc:${layer}:${id}`, 10 * 60_000, async () => {
    const col = COL[layer];
    const table = await districtTable(layer);
    const row = table.find((r) => r.id === id);
    if (!row) return null;
    const meds = table.map((r) => r.med).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    const longs = table.map((r) => r.long6).sort((a, b) => a - b);
    const counts = table.map((r) => r.n).sort((a, b) => a - b);
    const mid = (a: number[]) => a[Math.floor(a.length / 2)];
    const months = await q(`SELECT to_char(first_seen AT TIME ZONE 'America/New_York', 'YYYY-MM') m, count(*)::int n FROM pb_episodes WHERE ${col}=$1 GROUP BY 1 ORDER BY 1`, [id]);
    const biggest = await q(`SELECT id, first_seen, ended_at, ${FIN} fin, cust_peak, cause FROM pb_episodes WHERE ${col}=$1 ORDER BY cust_peak DESC LIMIT 5`, [id]);
    const longest = await q(`SELECT id, first_seen, ended_at, ${FIN} fin, cust_peak FROM pb_episodes WHERE ${col}=$1 AND ${DONE} ORDER BY ${FIN} - first_seen DESC LIMIT 5`, [id]);
    const other: LayerKey = layer === 'cb' ? 'council' : layer === 'town' || layer === 'wclegis' ? (layer === 'town' ? 'wclegis' : 'town') : 'cb';
    const split = await q(`SELECT ${COL[other]} id, count(*)::int n FROM pb_episodes WHERE ${col}=$1 AND ${COL[other]} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 6`, [id]);
    const spots = await q(`SELECT cell, count(*)::int n, count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date)::int days, avg(lat) lat, avg(lng) lng
      FROM pb_episodes WHERE ${col}=$1 GROUP BY cell ORDER BY days DESC, n DESC LIMIT 5`, [id]);
    const now = await q(`SELECT count(*)::int n, coalesce(sum(cust_now),0)::int cust FROM pb_episodes WHERE ${col}=$1 AND ended_at IS NULL AND missing_since IS NULL`, [id]);
    const totalDays = (await totals()).days;
    return {
      layer, id, row, table: table.length, totalDays,
      medianBoard: { med: mid(meds), long6: mid(longs), n: mid(counts) },
      months, biggest, longest, split: { layer: other, rows: split.map((s) => ({ ...s, name: findDistrict(other, s.id)?.name ?? s.id })) },
      spots, now: now[0],
    };
  });
}

export async function districtCsv(layer: LayerKey, id: string): Promise<string> {
  const rows = await q(`SELECT id, utility, first_seen, last_seen, ended_at, ${FIN} restored_est, cust_peak, cause, problem, etr_first, etr_now, etr_changes,
    t_assigned, t_dispatched, t_arrived, lat, lng, cb, council, assembly, senate, congress, town, first_dir, last_dir
    FROM pb_episodes WHERE ${COL[layer]}=$1 ORDER BY first_seen`, [id]);
  const cols = Object.keys(rows[0] ?? { id: 1 });
  const esc = (v: any) => (v == null ? '' : v instanceof Date ? v.toISOString() : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

export function layerList(layer: LayerKey) {
  return DISTRICTS[layer];
}

export { nyDayKey };
