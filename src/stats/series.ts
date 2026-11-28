// Time series for the interactive charts: outages plus optional layers, bucketed to suit the range.
import { q } from '../db.ts';
import { cached } from './stats.ts';
import { hourOfWeek, usualByHourOfWeek } from './stats.ts';

export const RANGES: Record<string, { label: string; ms: number | null; bucket: number }> = {
  '1d': { label: '1D', ms: 86_400_000, bucket: 15 * 60 },
  '2d': { label: '2D', ms: 2 * 86_400_000, bucket: 15 * 60 },
  '7d': { label: '1W', ms: 7 * 86_400_000, bucket: 3600 },
  '1m': { label: '1M', ms: 30 * 86_400_000, bucket: 3 * 3600 },
  '3m': { label: '3M', ms: 91 * 86_400_000, bucket: 6 * 3600 },
  '1y': { label: '1Y', ms: 365 * 86_400_000, bucket: 86_400 },
  all: { label: 'All', ms: null, bucket: 86_400 },
};

export const LAYER_KEYS = ['coned', 'pseg', 'usual', 'outages', 'temp', 'feels', 'precip', 'snow', 'gust', 'load_nyc', 'load_li'] as const;

export async function series(range: string) {
  const R = RANGES[range] ?? RANGES['2d'];
  return cached(`series:${range}`, R.bucket <= 900 ? 60_000 : 10 * 60_000, async () => {
    const now = Date.now();
    const first = (await q(`SELECT min(generated_at) t FROM pb_snapshots`))[0].t as Date;
    const from = R.ms ? Math.max(first.getTime(), now - R.ms) : first.getTime();
    const b = R.bucket;
    const start = Math.floor(from / 1000 / b) * b, end = Math.floor(now / 1000 / b) * b;
    const t: number[] = [];
    for (let x = start; x <= end; x += b) t.push(x);
    const idx = new Map(t.map((x, i) => [x, i]));
    const col = () => new Array<number | null>(t.length).fill(null);
    const out: Record<string, (number | null)[]> = Object.fromEntries(LAYER_KEYS.map((k) => [k, col()]));
    const bin = (e: string) => `floor(extract(epoch FROM ${e}) / ${b})::bigint * ${b}`;
    const fromD = new Date(start * 1000);

    const snaps = await q(`SELECT ${bin('generated_at')} AS b, utility, max(cust_out)::int v, max(n_outages)::int n FROM pb_snapshots WHERE generated_at >= $1 GROUP BY 1, 2`, [fromD]);
    const outs = new Map<number, number>();
    for (const r of snaps) {
      const i = idx.get(Number(r.b)); if (i == null) continue;
      out[r.utility === 'coned' ? 'coned' : 'pseg'][i] = r.v;
      outs.set(i, (outs.get(i) ?? 0) + (r.n ?? 0));
    }
    for (const [i, n] of outs) out.outages[i] = n;
    if (b < 86_400) {
      const usual = await usualByHourOfWeek('coned');
      t.forEach((x, i) => { out.usual[i] = usual[hourOfWeek(new Date(x * 1000))]; });
    }
    const w = await q(`SELECT ${bin('ts')} AS b, avg(temp_f) temp, avg(feels_f) feels, sum(precip_in) precip, sum(snow_in) snow, max(gust_mph) gust
      FROM pb_weather_hourly WHERE ts >= $1 AND ts <= now() GROUP BY 1`, [fromD]);
    for (const r of w) {
      const i = idx.get(Number(r.b)); if (i == null) continue;
      out.temp[i] = round1(r.temp); out.feels[i] = round1(r.feels); out.precip[i] = round2(r.precip); out.snow[i] = round2(r.snow); out.gust[i] = round1(r.gust);
    }
    const l = await q(`SELECT ${bin('ts')} AS b, zone, avg(mw) mw FROM pb_load WHERE ts >= $1 GROUP BY 1, 2`, [fromD]);
    for (const r of l) { const i = idx.get(Number(r.b)); if (i != null) out[r.zone === 'nyc' ? 'load_nyc' : 'load_li'][i] = Math.round(r.mw); }

    // Hourly sources: carry each reading forward through the sub-hour buckets, but never across a real gap.
    if (b < 3600) {
      const steps = Math.round(3600 / b);
      for (const k of ['temp', 'feels', 'gust', 'load_nyc', 'load_li']) {
        const a = out[k]; let last: number | null = null, age = 0;
        for (let i = 0; i < a.length; i++) {
          if (a[i] != null) { last = a[i]; age = 0; } else if (last != null && ++age < steps) a[i] = last;
        }
      }
    }
    const alerts = await q(`SELECT name, kind, significance, starts, ends, ugcs FROM pb_alerts WHERE ends >= $1 ORDER BY starts`, [fromD]);
    // Storm mode: stretches of updates where a utility's map wasn't in normal ("BLUESKY") mode.
    const storm = await q(`SELECT utility, min(generated_at) s, max(generated_at) e FROM (
        SELECT utility, generated_at, mode, sum((mode IS DISTINCT FROM lag_mode)::int) OVER (PARTITION BY utility ORDER BY generated_at) grp
        FROM (SELECT utility, generated_at, coalesce(mode, 'BLUESKY') mode, lag(coalesce(mode, 'BLUESKY')) OVER (PARTITION BY utility ORDER BY generated_at) lag_mode FROM pb_snapshots WHERE generated_at >= $1) a) b
      WHERE mode <> 'BLUESKY' GROUP BY utility, grp`, [fromD]);
    const bands = [
      ...alerts.map((a) => ({ s: a.starts.getTime() / 1000, e: a.ends.getTime() / 1000, label: a.name, kind: a.kind, sig: a.significance })),
      ...storm.map((x) => ({ s: x.s.getTime() / 1000, e: x.e.getTime() / 1000, label: `${x.utility === 'coned' ? 'Con Edison' : 'PSEG Long Island'} storm mode`, kind: 'stormmode', sig: 'W' })),
    ];
    return { range, bucket: b, t, ...out, bands };
  });
}

const round1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);
const round2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100);

/** For each weather warning, outages that started during it (plus 6 hours after) against a typical day's pace. */
export async function warningImpact() {
  return cached('warnimpact', 60 * 60_000, async () => {
    const base = (await q(`SELECT count(*)::float / greatest(1, extract(epoch FROM max(first_seen) - min(first_seen)) / 3600) per_h FROM pb_episodes WHERE utility='coned' AND NOT censored`))[0].per_h as number;
    const rows = await q(`SELECT a.id, a.name, a.kind, a.starts, a.ends,
        (SELECT count(*) FROM pb_episodes e WHERE e.utility='coned' AND e.first_seen >= a.starts AND e.first_seen < a.ends + interval '6 hours')::int n,
        (SELECT max(cust_out) FROM pb_snapshots s WHERE s.utility='coned' AND s.generated_at >= a.starts AND s.generated_at < a.ends + interval '6 hours')::int peak
      FROM pb_alerts a WHERE a.significance = 'W' AND a.starts >= (SELECT min(first_seen) FROM pb_episodes) ORDER BY a.starts`);
    // The same warning is issued county by county; merge overlapping ones with the same name.
    const merged: typeof rows = [];
    for (const r of rows) {
      const m = merged.find((x) => x.name === r.name && r.starts <= x.ends && r.ends >= x.starts);
      if (!m) { merged.push({ ...r }); continue; }
      if (r.starts < m.starts) m.starts = r.starts;
      if (r.ends > m.ends) m.ends = r.ends;
      m.n = Math.max(m.n, r.n); m.peak = Math.max(m.peak ?? 0, r.peak ?? 0);
    }
    for (const m of merged) {
      m.n = (await q(`SELECT count(*)::int n FROM pb_episodes WHERE utility='coned' AND first_seen >= $1 AND first_seen < $2::timestamptz + interval '6 hours'`, [m.starts, m.ends]))[0].n;
    }
    return merged.map((r) => {
      const hours = (r.ends.getTime() - r.starts.getTime()) / 3600_000 + 6;
      const expected = base * hours;
      return { ...r, hours, expected, ratio: r.n / Math.max(1, expected) };
    }).sort((a, b) => b.ratio - a.ratio);
  });
}

/** Daily Con Edison outages against the day's peak NYC electricity demand and high temperature. */
export async function dailyDrivers() {
  return cached('drivers', 60 * 60_000, async () => {
    const rows = await q(`WITH d AS (SELECT (first_seen AT TIME ZONE 'America/New_York')::date AS day, count(*)::int n FROM pb_episodes WHERE utility='coned' AND NOT censored GROUP BY 1),
      l AS (SELECT (ts AT TIME ZONE 'America/New_York')::date AS day, max(mw) mw FROM pb_load WHERE zone='nyc' GROUP BY 1)
      SELECT d.day, d.n, l.mw, w.tmax_f FROM d JOIN l ON l.day = d.day LEFT JOIN pb_weather w ON w.day = d.day
      WHERE d.day > (SELECT (min(first_seen) AT TIME ZONE 'America/New_York')::date FROM pb_episodes) AND d.day < (now() AT TIME ZONE 'America/New_York')::date`);
    const rank = (a: number[]) => { const o = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]); const r = new Array(a.length); o.forEach(([, i], k) => (r[i] = k)); return r; };
    const corr = (a: number[], b: number[]) => { const n = a.length, ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n; let ab = 0, aa = 0, bb = 0; for (let i = 0; i < n; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; } return ab / Math.sqrt(aa * bb); };
    const n = rows.map((r) => r.n), mw = rows.map((r) => r.mw), t = rows.filter((r) => r.tmax_f != null);
    // Demand bands: typical outages on days in each band of peak NYC demand.
    const bands = [[0, 6000], [6000, 7000], [7000, 8000], [8000, 9000], [9000, 10000], [10000, 99999]].map(([lo, hi]) => {
      const d = rows.filter((r) => r.mw >= lo && r.mw < hi).map((r) => r.n).sort((a, b) => a - b);
      return { lo, hi, days: d.length, med: d.length ? d[Math.floor(d.length / 2)] : 0 };
    }).filter((b) => b.days);
    return { days: rows.length, rhoLoad: corr(rank(n), rank(mw)), rhoTemp: corr(rank(t.map((r) => r.n)), rank(t.map((r) => r.tmax_f))), bands, maxDay: rows.reduce((m, r) => (r.mw > (m?.mw ?? 0) ? r : m), null as any) };
  });
}
