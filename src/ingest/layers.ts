// Extra time series for the charts: hourly weather (Open-Meteo), electricity demand (NYISO) and
// National Weather Service warnings (Iowa Environmental Mesonet's VTEC archive).
import zlib from 'node:zlib';
import { q } from '../db.ts';
import { getJson, limiter } from './fetch.ts';
import { UA } from '../config.ts';
import { nyDate } from '../lib/time.ts';
import { logForecast } from '../stats/forecast.ts';

const W = 'latitude=40.78&longitude=-73.97&hourly=temperature_2m,apparent_temperature,precipitation,snowfall,wind_gusts_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=GMT';

async function storeHourly(d: any, forecastFrom: number) {
  const t: string[] = d.hourly?.time ?? [];
  const rows: unknown[][] = [];
  for (let i = 0; i < t.length; i++) {
    if (d.hourly.temperature_2m[i] == null) continue;
    const ts = new Date(t[i] + 'Z');
    rows.push([ts, d.hourly.temperature_2m[i], d.hourly.apparent_temperature[i], d.hourly.precipitation[i], d.hourly.snowfall[i], d.hourly.wind_gusts_10m[i], ts.getTime() >= forecastFrom]);
  }
  for (let i = 0; i < rows.length; i += 500) {
    const b = rows.slice(i, i + 500), vals: unknown[] = [];
    const ph = b.map((r, j) => { vals.push(...r); const k = j * 7; return `($${k + 1},$${k + 2},$${k + 3},$${k + 4},$${k + 5},$${k + 6},$${k + 7})`; });
    await q(`INSERT INTO pb_weather_hourly (ts, temp_f, feels_f, precip_in, snow_in, gust_mph, forecast) VALUES ${ph.join(',')}
      ON CONFLICT (ts) DO UPDATE SET temp_f=EXCLUDED.temp_f, feels_f=EXCLUDED.feels_f, precip_in=EXCLUDED.precip_in, snow_in=EXCLUDED.snow_in, gust_mph=EXCLUDED.gust_mph, forecast=EXCLUDED.forecast
      WHERE pb_weather_hourly.forecast OR NOT EXCLUDED.forecast`, vals);
  }
}

export async function refreshWeatherHourly(start = '2026-02-15') {
  const have = (await q(`SELECT (max(ts) AT TIME ZONE 'UTC')::date AS d FROM pb_weather_hourly WHERE NOT forecast`))[0]?.d;
  const from = have && have > start ? have : start;
  const end = new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 10);
  if (from < end) await storeHourly(await getJson(`https://archive-api.open-meteo.com/v1/archive?${W}&start_date=${from}&end_date=${end}`), Infinity);
  await storeHourly(await getJson(`https://api.open-meteo.com/v1/forecast?${W}&past_days=7&forecast_days=8`), Date.now());
}

/** Minimal zip reader: returns each file's text (stored or deflated entries only). */
export function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) return out;
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), loc = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const dataAt = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
    const raw = buf.subarray(dataAt, dataAt + csize);
    out.set(name, (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8'));
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

// NYISO real-time actual load, 5-minute, by zone. N.Y.C. = zone J (Con Edison's city), LONGIL = zone K.
// Recent days are single CSVs; older ones live in monthly zips.
const monthCache = new Map<string, Map<string, string>>();
async function nyisoDay(day: string): Promise<{ ts: Date; zone: string; mw: number }[]> {
  const ymd = day.replace(/-/g, '');
  let text: string | undefined;
  const r = await fetch(`http://mis.nyiso.com/public/csv/pal/${ymd}pal.csv`, { headers: { 'User-Agent': UA } });
  if (r.ok) text = await r.text();
  else {
    const month = ymd.slice(0, 6);
    if (!monthCache.has(month)) {
      const z = await fetch(`http://mis.nyiso.com/public/csv/pal/${month}01pal_csv.zip`, { headers: { 'User-Agent': UA } });
      monthCache.set(month, z.ok ? unzip(Buffer.from(await z.arrayBuffer())) : new Map());
    }
    text = monthCache.get(month)!.get(`${ymd}pal.csv`);
  }
  if (!text) return [];
  const sums = new Map<string, { s: number; n: number }>();
  for (const line of text.split('\n').slice(1)) {
    const c = line.split(',').map((x) => x.replace(/"/g, ''));
    if (c.length < 5 || (c[2] !== 'N.Y.C.' && c[2] !== 'LONGIL')) continue;
    const m = c[0].match(/(\d+)\/(\d+)\/(\d+) (\d+):/); if (!m) continue;
    // Time Zone column is EST or EDT.
    const off = c[1] === 'EDT' ? 4 : 5;
    const ts = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4] + off));
    const k = `${ts.toISOString()}|${c[2]}`;
    const a = sums.get(k) ?? { s: 0, n: 0 }; a.s += Number(c[4]); a.n++; sums.set(k, a);
  }
  return [...sums].map(([k, a]) => { const [t, z] = k.split('|'); return { ts: new Date(t), zone: z === 'N.Y.C.' ? 'nyc' : 'li', mw: a.s / a.n }; });
}

export async function refreshLoad(start = '2026-02-15') {
  // Fetch every day that is missing hours, plus the last two days (today's file grows through the day).
  const complete = new Set((await q(`SELECT (ts AT TIME ZONE 'America/New_York')::date::text AS d FROM pb_load WHERE zone='nyc' GROUP BY 1 HAVING count(*) >= 23`)).map((r) => r.d));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const recent = new Set([today, new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10)]);
  const days: string[] = [];
  for (let d = new Date(start + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= today; d = new Date(d.getTime() + 86_400_000)) {
    const k = d.toISOString().slice(0, 10);
    if (!complete.has(k) || recent.has(k)) days.push(k);
  }
  const run = limiter(3);
  await Promise.all(days.map((day) => run(async () => {
    const rows = await nyisoDay(day);
    for (let i = 0; i < rows.length; i += 400) {
      const b = rows.slice(i, i + 400), vals: unknown[] = [];
      const ph = b.map((r, j) => { vals.push(r.ts, r.zone, r.mw); return `($${j * 3 + 1},$${j * 3 + 2},$${j * 3 + 3})`; });
      await q(`INSERT INTO pb_load (ts, zone, mw) VALUES ${ph.join(',')} ON CONFLICT (ts, zone) DO UPDATE SET mw=EXCLUDED.mw`, vals);
    }
  })));
}

// NYISO's load forecast: issued each morning for that day and the next five, hourly, local time.
export async function refreshLoadForecast() {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const days = [today, new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10)];
  for (const day of days) {
    const r = await fetch(`http://mis.nyiso.com/public/csv/isolf/${day.replace(/-/g, '')}isolf.csv`, { headers: { 'User-Agent': UA } });
    if (!r.ok) continue;
    const lines = (await r.text()).trim().split('\n');
    const head = lines[0].split(',').map((x) => x.replace(/"/g, ''));
    const iNyc = head.indexOf('N.Y.C.'), iLi = head.indexOf('Longil');
    const vals: unknown[] = [], ph: string[] = [];
    for (const line of lines.slice(1)) {
      const c = line.split(',').map((x) => x.replace(/"/g, ''));
      const m = c[0].match(/(\d+)\/(\d+)\/(\d+) (\d+):/); if (!m) continue;
      const ts = nyDate(+m[3], +m[1], +m[2], +m[4]);
      for (const [zone, i] of [['nyc', iNyc], ['li', iLi]] as const) {
        const k = vals.length; vals.push(ts, zone, Number(c[i]), day); ph.push(`($${k + 1},$${k + 2},$${k + 3},$${k + 4})`);
      }
    }
    if (ph.length) await q(`INSERT INTO pb_load_forecast (ts, zone, mw, issued) VALUES ${ph.join(',')}
      ON CONFLICT (ts, zone) DO UPDATE SET mw=EXCLUDED.mw, issued=EXCLUDED.issued WHERE pb_load_forecast.issued <= EXCLUDED.issued`, vals);
    return day;
  }
  return null;
}

// NWS watches/warnings/advisories for the counties and forecast zones we cover.
const UGCS = ['NYC005', 'NYC047', 'NYC061', 'NYC081', 'NYC085', 'NYC119', 'NYC059', 'NYC103',
  'NYZ072', 'NYZ073', 'NYZ074', 'NYZ075', 'NYZ176', 'NYZ178', 'NYZ071', 'NYZ078', 'NYZ079', 'NYZ080', 'NYZ081', 'NYZ177', 'NYZ179'];
export const ALERT_KINDS: Record<string, string> = {
  SV: 'storm', TO: 'storm', FF: 'flood', FA: 'flood', FL: 'flood', CF: 'flood', HT: 'heat', EH: 'heat', XH: 'heat',
  WS: 'winter', BZ: 'winter', WW: 'winter', IS: 'winter', LE: 'winter', WC: 'cold', EC: 'cold', CW: 'cold', XC: 'cold',
  HW: 'wind', WI: 'wind', HU: 'tropical', TR: 'tropical', SS: 'tropical', TI: 'tropical', HI: 'tropical',
};

export async function refreshAlerts(start = '2026-02-01') {
  const end = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const events = new Map<string, { name: string; ph: string; sig: string; start: Date; end: Date; ugcs: Set<string> }>();
  for (const ugc of UGCS) {
    let d: any;
    try { d = await getJson(`https://mesonet.agron.iastate.edu/json/vtec_events_byugc.py?ugc=${ugc}&sdate=${start}&edate=${end}`); } catch { continue; }
    for (const e of d.events ?? []) {
      if (!['W', 'Y'].includes(e.significance) || !ALERT_KINDS[e.phenomena]) continue; // warnings and advisories only
      const key = `${e.wfo}.${e.phenomena}.${e.significance}.${e.eventid}.${e.issue.slice(0, 4)}`;
      const s = new Date(e.issue), x = new Date(e.expire);
      if (!(x > s)) continue;
      const a = events.get(key) ?? { name: e.name, ph: e.phenomena, sig: e.significance, start: s, end: x, ugcs: new Set<string>() };
      if (s < a.start) a.start = s; if (x > a.end) a.end = x; a.ugcs.add(ugc); events.set(key, a);
    }
  }
  for (const [id, e] of events) {
    await q(`INSERT INTO pb_alerts (id, name, phenomena, significance, kind, starts, ends, ugcs) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (id) DO UPDATE SET starts=EXCLUDED.starts, ends=EXCLUDED.ends, ugcs=EXCLUDED.ugcs`, [id, e.name, e.ph, e.sig, ALERT_KINDS[e.ph], e.start, e.end, [...e.ugcs]]);
  }
  return events.size;
}

export function startLayers() {
  const run = () => Promise.allSettled([refreshWeatherHourly(), refreshLoad(), refreshAlerts(), refreshLoadForecast()])
    .then((r) => r.forEach((x) => x.status === 'rejected' && console.error('[layers]', String(x.reason).slice(0, 200))))
    .then(() => logForecast().catch((e) => console.error('[forecast]', String(e).slice(0, 200))));
  run();
  setInterval(run, 60 * 60_000);
}
