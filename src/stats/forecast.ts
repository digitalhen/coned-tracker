// Outage forecast: the threshold GLM (trained in model/, exported to data/model/outage-model.json) run on the
// Open-Meteo forecast and NYISO's load forecast, hour by hour, plus where the outages are likely to land.
import fs from 'node:fs';
import path from 'node:path';
import { kvGet, kvSet, q } from '../db.ts';
import { findDistrict, type LayerKey } from '../lib/districts.ts';
import { nyDate, nyDayKey, nyParts } from '../lib/time.ts';
import { cached } from './stats.ts';

type Imp = { intercept: number; lin: number[]; sq: number[]; hour: number[]; weekend: number };
type Model = {
  version: string; trained: { hours: number; through: string; from: string };
  glm: { intercept: number; coef: Record<string, number> };
  impute: Record<'load' | 'load_max24' | 'load_mean72' | 'load_hi72', Imp>;
  band: Record<'p10' | 'p25' | 'p50' | 'p75' | 'p90', number>; within80: number; normal_day: number; normal_by_dow: number[];
  skill: { threshold: number; elevated_days: number; caught: number; false_alarms: number; days: number; spearman: number };
  areas: { keys: string[]; regimes: string[]; groups: Record<string, string[]>; shares: Record<string, number[]>; eval: Record<string, any> };
  backtest: Record<string, Record<string, Record<string, number | null>>>;
  holdout: { set: string; actual: number; predicted: number; ratio: number; daily_r: number }[];
};
export const MODEL: Model = JSON.parse(fs.readFileSync(path.resolve('data/model/outage-model.json'), 'utf8'));

const H = 3600_000;
const GROUP_NAMES: Record<string, string> = { demand: 'Electricity demand', heat: 'Heat', wind: 'Wind', rain: 'Rain', winter: 'Snow and cold' };

export type In = { ts: Date; temp: number | null; feels: number | null; precip: number | null; snow: number | null; gust: number | null; load: number | null; wxForecast: boolean; loadSrc: 'actual' | 'forecast' | 'none' };

/** Hourly inputs from 4 days back (rolling windows need them) to the end of the weather forecast. */
async function inputs(now: Date) {
  const from = new Date(Math.floor(now.getTime() / H) * H - 6 * 24 * H);
  const [wx, la, lf] = await Promise.all([
    q(`SELECT ts, temp_f, feels_f, precip_in, snow_in, gust_mph, forecast FROM pb_weather_hourly WHERE ts >= $1 ORDER BY ts`, [from]),
    q(`SELECT date_trunc('hour', ts) ts, avg(mw) mw FROM pb_load WHERE zone='nyc' AND ts >= $1 GROUP BY 1`, [from]),
    q(`SELECT ts, mw, issued FROM pb_load_forecast WHERE zone='nyc' AND ts >= $1`, [from]),
  ]);
  const actual = new Map(la.map((r) => [new Date(r.ts).getTime(), Number(r.mw)]));
  const fc = new Map(lf.map((r) => [new Date(r.ts).getTime(), Number(r.mw)]));
  const issued = lf.reduce((m, r) => (String(r.issued) > m ? String(r.issued) : m), '');
  const byT = new Map(wx.map((r) => [new Date(r.ts).getTime(), r]));
  const last = wx.length ? new Date(wx[wx.length - 1].ts).getTime() : from.getTime();
  const rows: In[] = [];
  for (let t = from.getTime(); t <= last; t += H) {
    const w = byT.get(t);
    const a = actual.get(t), f = fc.get(t);
    rows.push({ ts: new Date(t), temp: w?.temp_f ?? null, feels: w?.feels_f ?? null, precip: w?.precip_in ?? null, snow: w?.snow_in ?? null, gust: w?.gust_mph ?? null,
      load: a ?? f ?? null, wxForecast: !!w?.forecast, loadSrc: a != null ? 'actual' : f != null ? 'forecast' : 'none' });
  }
  // Short weather gaps: carry across up to 3 hours.
  for (const k of ['temp', 'feels', 'precip', 'snow', 'gust'] as const) {
    for (let i = 1; i < rows.length; i++) if (rows[i][k] == null && rows[i - 1][k] != null) {
      let j = i; while (j < rows.length && rows[j][k] == null && j - i < 3) j++;
      if (j < rows.length && rows[j][k] != null) for (let x = i; x < j; x++) rows[x][k] = rows[i - 1][k];
    }
  }
  return { rows, loadIssued: issued || null };
}

/** pandas-style trailing rolling window (min_periods = n/2, NaNs skipped). */
function roll(a: (number | null)[], n: number, fn: 'max' | 'min' | 'sum' | 'mean'): (number | null)[] {
  const out: (number | null)[] = [];
  for (let i = 0; i < a.length; i++) {
    const w = a.slice(Math.max(0, i - n + 1), i + 1).filter((v): v is number => v != null);
    if (w.length < Math.max(1, Math.floor(n / 2))) { out.push(null); continue; }
    out.push(fn === 'max' ? Math.max(...w) : fn === 'min' ? Math.min(...w) : fn === 'sum' ? w.reduce((s, v) => s + v, 0) : w.reduce((s, v) => s + v, 0) / w.length);
  }
  return out;
}

const hinge = (x: number) => Math.max(0, x);
const l1p = (x: number) => Math.log1p(x * 10);

/** Features exactly as model/data.py + hinge_features build them. */
function features(rows: In[]) {
  const col = (k: keyof In) => rows.map((r) => r[k] as number | null);
  const temp = col('temp'), precip = col('precip'), snow = col('snow'), gust = col('gust'), load = col('load');
  const over80 = temp.map((v) => (v == null ? null : hinge(v - 80))), under32 = temp.map((v) => (v == null ? null : hinge(32 - v)));
  const F = {
    temp_max24: roll(temp, 24, 'max'), temp_min24: roll(temp, 24, 'min'), temp_mean72: roll(temp, 72, 'mean'),
    heat_dh72: roll(over80, 72, 'sum'), heat_dh24: roll(over80, 24, 'sum'), cold_dh72: roll(under32, 72, 'sum'),
    precip_3h: roll(precip, 3, 'sum'), precip_24h: roll(precip, 24, 'sum'), precip_72h: roll(precip, 72, 'sum'),
    snow_24h: roll(snow, 24, 'sum'), snow_72h: roll(snow, 72, 'sum'), gust_max3: roll(gust, 3, 'max'), gust_max24: roll(gust, 24, 'max'),
    load_max24: roll(load, 24, 'max'), load_mean72: roll(load, 72, 'mean'), load_hi72: roll(load.map((v) => (v == null ? null : hinge(v - 9000))), 72, 'sum'),
  };
  return rows.map((r, i) => {
    const p = nyParts(r.ts), wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.wd), weekend = wd >= 5 ? 1 : 0;
    const f: Record<string, number | null> = { temp: r.temp, feels: r.feels, hour: p.h, weekend };
    for (const [k, a] of Object.entries(F)) f[k] = a[i];
    // Demand stand-in where neither actual nor NYISO forecast exists (past NYISO's ~6-day horizon).
    const base = [f.temp, f.feels, f.temp_max24, f.temp_mean72, f.heat_dh72];
    const ok = base.every((v) => v != null);
    const est = (k: keyof Model['impute']) => { const m = MODEL.impute[k]; return m.intercept + base.reduce((s: number, v, j) => s + m.lin[j] * v! + m.sq[j] * v! * v!, 0) + m.hour[p.h] + m.weekend * weekend; };
    let loadEst = false;
    let L = r.load;
    if (L == null && ok) { L = est('load'); loadEst = true; }
    for (const k of ['load_max24', 'load_mean72', 'load_hi72'] as const) if (f[k] == null && ok) { f[k] = est(k); loadEst = true; }
    if (loadEst && ok) { f.load_max24 = Math.max(f.load_max24 ?? 0, L ?? 0); }
    const need = [r.temp, f.temp_max24, f.temp_min24, f.heat_dh72, f.gust_max3, f.gust_max24, f.precip_3h, L, f.load_max24];
    if (need.some((v) => v == null)) return null;
    const X: Record<string, number> = {
      load_k: (L! - 7000) / 1000, load_hi: hinge(L! - 8500) / 1000, loadmax24_hi: hinge(f.load_max24! - 8500) / 1000, load_hi72: f.load_hi72! / 1000,
      heat72: f.heat_dh72! / 100, heat24: f.heat_dh24! / 100, tmax_hi: hinge(f.temp_max24! - 85) / 10, tmin_hi: hinge(f.temp_min24! - 70) / 5,
      cold72: f.cold_dh72! / 100, gust3_hi: hinge(f.gust_max3! - 25) / 10, gust24_hi: hinge(f.gust_max24! - 30) / 10,
      rain3: l1p(f.precip_3h!), rain24: l1p(f.precip_24h!), rain72: l1p(f.precip_72h!), snow24: l1p(f.snow_24h!), snow72: l1p(f.snow_72h!), weekend,
    };
    for (let h = 1; h < 24; h++) X[`h${h}`] = p.h === h ? 1 : 0;
    return { X, load: L!, loadEst: loadEst || r.loadSrc === 'none', f };
  });
}

/** Expected outages for one hour, split into a normal part and extra from each kind of weather. */
function predictHour(X: Record<string, number>) {
  const c = MODEL.glm.coef, groups = MODEL.areas.groups;
  const inGroup = new Set(Object.values(groups).flat());
  let other = MODEL.glm.intercept;
  for (const [k, v] of Object.entries(X)) if (!inGroup.has(k)) other += (c[k] ?? 0) * v;
  const logs: Record<string, number> = {};
  for (const [g, cols] of Object.entries(groups)) logs[g] = cols.reduce((s, k) => s + (c[k] ?? 0) * (X[k] ?? 0), 0);
  const base = Math.exp(other), total = base * Math.exp(Object.values(logs).reduce((s, v) => s + v, 0));
  const pos = Object.fromEntries(Object.entries(logs).map(([g, v]) => [g, Math.max(0, v)]));
  const ps = Object.values(pos).reduce((s, v) => s + v, 0), excess = Math.max(0, total - base);
  const regimes: Record<string, number> = { normal: Math.min(base, total) };
  for (const g of Object.keys(groups)) regimes[g] = ps > 0 ? (pos[g] / ps) * excess : 0;
  return { total, base, logs, regimes };
}

export type ForecastHour = { ts: Date; expected: number; normal: number; actual: number | null; temp: number | null; gust: number | null; precip: number | null; snow: number | null; load: number; loadEst: boolean; wxForecast: boolean };
export type Driver = { group: string; label: string; mult: number; dir: 'up' | 'down'; text: string };
export type AreaFc = { key: string; layer: LayerKey; id: string; name: string; label: string; expected: number; normal: number; ratio: number; chance: number };
export type ForecastDay = {
  day: string; expected: number; lo: number; hi: number; normal: number; ratio: number; level: 'low' | 'normal' | 'high' | 'severe';
  observed: number | null; partial: boolean; tmax: number | null; tmin: number | null; gust: number | null; rain: number; snow: number; peakLoad: number;
  loadSrc: 'actual' | 'forecast' | 'estimated'; drivers: Driver[]; regimes: Record<string, number>; hours: ForecastHour[]; moved: number | null;
};

const levelOf = (x: number): ForecastDay['level'] => { const r = Math.round(x * 10) / 10; return r >= 3 ? 'severe' : r >= 1.6 ? 'high' : r <= 0.75 ? 'low' : 'normal'; };

function driverText(g: string, d: { tmax: number | null; tmin: number | null; gust: number | null; rain: number; rainPrior: number; snow: number; peakLoad: number; loadSrc: string }, up: boolean) {
  const src = d.loadSrc === 'forecast' ? 'NYISO forecast' : d.loadSrc === 'actual' ? 'NYISO' : 'estimated from the weather';
  switch (g) {
    case 'demand': return up ? `NYC demand peaking near ${(d.peakLoad / 1000).toFixed(1)} GW (${src})` : `Light demand, about ${(d.peakLoad / 1000).toFixed(1)} GW at peak (${src})`;
    case 'heat': return `High of ${Math.round(d.tmax ?? 0)}°F${d.tmin != null && d.tmin >= 72 ? `, staying above ${Math.round(d.tmin)}°F overnight` : ''}, after the last few days' heat`;
    case 'wind': return `Gusts up to ${Math.round(d.gust ?? 0)} mph`;
    case 'rain':
      if (d.rain >= 0.1) return `${d.rain.toFixed(1)} in of rain${d.rainPrior >= 0.25 ? `, on top of ${d.rainPrior.toFixed(1)} in over the 3 days before` : ''}`;
      if (d.rainPrior >= 0.25) return `Ground still wet: ${d.rainPrior.toFixed(1)} in of rain over the 3 days before${d.rain >= 0.01 ? `, a little more today` : ''}`;
      return 'Showers';
    case 'winter': return d.snow >= 0.5 ? `${d.snow.toFixed(1)} inches of snow` : 'Cold, below freezing';
    default: return GROUP_NAMES[g] ?? g;
  }
}

/** The live forecast, or with `asOf`, a replay built only from forecasts that existed at that moment. */
export async function forecast(now = new Date(), opts: { asOf?: boolean } = {}) {
  return cached(opts.asOf ? `forecast:asof:${now.toISOString()}` : 'forecast', opts.asOf ? 24 * 3600_000 : 10 * 60_000, async () => {
    const { rows, loadIssued } = opts.asOf ? await (await import('./replay.ts')).replayInputs(now) : await inputs(now);
    const feats = features(rows);
    const today = nyDayKey(now);
    const p = nyParts(now);
    const midnight = nyDate(p.y, p.m, p.d);
    const yp = nyParts(new Date(midnight.getTime() - 36 * H)); // two days back
    const ymid = nyDate(yp.y, yp.m, yp.d), yday = nyDayKey(ymid);
    const obs = await q(`SELECT date_trunc('hour', first_seen) h, count(*)::int n FROM pb_episodes WHERE utility='coned' AND first_seen >= $1 AND first_seen < $2 GROUP BY 1`, [ymid, now]);
    const obsBy = new Map(obs.map((r) => [new Date(r.h).getTime(), r.n]));
    const nowH = Math.floor(now.getTime() / H) * H;

    const byDay = new Map<string, { hours: ForecastHour[]; regimes: Record<string, number>; logs: Record<string, number>[]; base: number[]; totals: number[] }>();
    rows.forEach((r, i) => {
      const f = feats[i]; if (!f) return;
      const day = nyDayKey(r.ts); if (day < yday) return;
      const pr = predictHour(f.X);
      const d = byDay.get(day) ?? { hours: [], regimes: {}, logs: [], base: [], totals: [] };
      const past = r.ts.getTime() < nowH;
      d.hours.push({ ts: r.ts, expected: pr.total, normal: pr.base, actual: r.ts.getTime() <= nowH ? obsBy.get(r.ts.getTime()) ?? 0 : null,
        temp: r.temp, gust: r.gust, precip: r.precip, snow: r.snow, load: f.load, loadEst: f.loadEst, wxForecast: r.wxForecast });
      for (const [g, v] of Object.entries(pr.regimes)) d.regimes[g] = (d.regimes[g] ?? 0) + v;
      d.logs.push(pr.logs); d.base.push(pr.base); d.totals.push(pr.total);
      void past;
      byDay.set(day, d);
    });

    const logged = opts.asOf ? [] : await q(`SELECT DISTINCT ON (day) day::text, expected FROM pb_forecast_log WHERE issued_at <= $1 AND day >= $2::date ORDER BY day, issued_at DESC`, [new Date(now.getTime() - 24 * H), today]).catch(() => []);
    const prev = new Map(logged.map((r) => [r.day, Number(r.expected)]));

    const days: ForecastDay[] = [], history: ForecastDay[] = [];
    for (const [day, d] of [...byDay].sort()) {
      if (d.hours.length < 20) continue; // the forecast's last, partial day
      const expected = d.totals.reduce((s, v) => s + v, 0), baseSum = d.base.reduce((s, v) => s + v, 0);
      const wd = (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7; // Mon=0
      const normal = MODEL.normal_by_dow[wd] ?? MODEL.normal_day;
      for (const h of d.hours) h.normal = (h.normal / Math.max(1e-6, baseSum)) * normal;
      // Driver multipliers: how much higher the day is with each kind of weather than without it.
      const without = (g: string) => d.base.reduce((s, b, i) => s + b * Math.exp(Object.entries(d.logs[i]).reduce((a, [k, v]) => a + (k === g ? 0 : v), 0)), 0);
      const temps = d.hours.map((h) => h.temp).filter((v): v is number => v != null);
      const gusts = d.hours.map((h) => h.gust).filter((v): v is number => v != null);
      const i0 = rows.findIndex((r) => r.ts.getTime() === d.hours[0].ts.getTime());
      const rain72 = rows.slice(Math.max(0, i0 - 72), i0 + d.hours.length).reduce((s, r) => s + (r.precip ?? 0), 0);
      const info = {
        tmax: temps.length ? Math.max(...temps) : null, tmin: temps.length ? Math.min(...temps) : null, gust: gusts.length ? Math.max(...gusts) : null,
        rain: d.hours.reduce((s, h) => s + (h.precip ?? 0), 0), snow: d.hours.reduce((s, h) => s + (h.snow ?? 0), 0), peakLoad: Math.max(...d.hours.map((h) => h.load)),
        loadSrc: (d.hours.some((h) => h.loadEst) ? 'estimated' : rows[i0] && rows.slice(i0, i0 + d.hours.length).every((r) => r.loadSrc === 'actual') ? 'actual' : 'forecast') as ForecastDay['loadSrc'],
      };
      const drivers: Driver[] = Object.keys(MODEL.areas.groups).map((g) => {
        const mult = expected / Math.max(1e-6, without(g));
        return { group: g, label: GROUP_NAMES[g], mult, dir: (mult >= 1 ? 'up' : 'down') as Driver['dir'], text: driverText(g, { ...info, rainPrior: Math.max(0, rain72 - info.rain) }, mult >= 1) };
      }).filter((x) => x.mult >= 1.1 || x.mult <= 0.9).sort((a, b) => Math.abs(Math.log(b.mult)) - Math.abs(Math.log(a.mult)));
      const isToday = day === today;
      const isPast = day < today;
      const observed = isToday || isPast ? d.hours.reduce((s, h) => s + (h.actual ?? 0), 0) : null;
      // Today: what's already happened plus the model for the hours still to come.
      const rest = isToday ? d.hours.filter((h) => h.ts.getTime() > nowH).reduce((s, h) => s + h.expected, 0) : 0;
      const exp = isToday ? observed! + rest : expected;
      const span = isToday ? rest : expected;
      (isPast ? history : days).push({ day, expected: exp, lo: (isToday ? observed! : 0) + span * MODEL.band.p10, hi: (isToday ? observed! : 0) + span * MODEL.band.p90, normal,
        ratio: exp / normal, level: levelOf(exp / normal), observed, partial: isToday, ...info, drivers,
        regimes: Object.fromEntries(Object.entries(d.regimes).map(([g, v]) => [g, (v / expected) * exp])), hours: d.hours,
        moved: prev.has(day) ? exp - prev.get(day)! : null });
    }
    const issuedAt = opts.asOf ? now.toISOString() : (await kvGet<string>('forecast:wx_at')) ?? now.toISOString();
    return { issuedAt, loadIssued, model: { version: MODEL.version, trained: MODEL.trained }, days, history };
  });
}

/** Where a day's outages are likely to land: each area's share under each kind of weather, weighted by the day's mix. */
export function areaForecast(day: ForecastDay): AreaFc[] {
  const A = MODEL.areas, S = A.shares;
  const normalTotal = day.normal;
  return A.keys.map((key, i) => {
    const expected = A.regimes.reduce((s, g) => s + (day.regimes[g] ?? 0) * (S[g]?.[i] ?? 0), 0);
    const normal = normalTotal * S.normal[i];
    const [layer, id] = key.split(':') as [LayerKey, string];
    const d = findDistrict(layer, id);
    return { key, layer, id, name: d?.name ?? id, label: d?.label ?? id, expected, normal, ratio: expected / Math.max(1e-6, normal), chance: 1 - Math.exp(-expected) };
  }).filter((a) => a.normal > 0.05 || a.expected > 0.2).sort((a, b) => b.expected - a.expected);
}

/** Called after each hourly layers refresh: note the weather time and keep a log of the daily forecasts. */
export async function logForecast() {
  await kvSet('forecast:wx_at', new Date().toISOString());
  const { bust } = await import('./stats.ts');
  bust('forecast');
  const fc = await forecast();
  const at = new Date();
  for (const d of fc.days) {
    await q(`INSERT INTO pb_forecast_log (issued_at, day, expected, lo, hi, normal) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [at, d.day, d.expected, d.lo, d.hi, d.normal]);
  }
}
