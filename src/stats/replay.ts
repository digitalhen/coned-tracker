// Forecast replays: rebuild the forecast inputs as they stood at a past moment. Before that moment, the weather
// and demand that happened; after it, Open-Meteo's archived earlier model runs (the run N days before each hour,
// N = how far ahead of the replay moment that hour is) and the NYISO load forecast issued that day.
import { q } from '../db.ts';
import { UA } from '../config.ts';
import { unzip } from '../ingest/layers.ts';
import { nyDate, nyDayKey } from '../lib/time.ts';
import type { In } from './forecast.ts';

const H = 3600_000;
const VARS = ['temperature_2m', 'apparent_temperature', 'precipitation', 'snowfall', 'wind_gusts_10m'] as const;

async function archivedWeather(from: Date, to: Date) {
  const hourly = VARS.flatMap((v) => [1, 2, 3, 4, 5, 6, 7].map((n) => `${v}_previous_day${n}`)).join(',');
  const d = (x: Date) => x.toISOString().slice(0, 10);
  const url = `https://previous-runs-api.open-meteo.com/v1/forecast?latitude=40.78&longitude=-73.97&hourly=${hourly}&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=GMT&start_date=${d(from)}&end_date=${d(to)}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`open-meteo previous runs ${r.status}`);
  return (await r.json()).hourly as Record<string, (number | null)[]> & { time: string[] };
}

async function isolfIssued(day: string): Promise<{ map: Map<number, number>; issued: string } | null> {
  const ymd = day.replace(/-/g, '');
  let text: string | undefined;
  const r = await fetch(`http://mis.nyiso.com/public/csv/isolf/${ymd}isolf.csv`, { headers: { 'User-Agent': UA } });
  if (r.ok) text = await r.text();
  else {
    const z = await fetch(`http://mis.nyiso.com/public/csv/isolf/${ymd.slice(0, 6)}01isolf_csv.zip`, { headers: { 'User-Agent': UA } });
    if (z.ok) text = unzip(Buffer.from(await z.arrayBuffer())).get(`${ymd}isolf.csv`);
  }
  if (!text) return null;
  const lines = text.trim().split('\n');
  const head = lines[0].split(',').map((x) => x.replace(/"/g, ''));
  const i = head.indexOf('N.Y.C.');
  const map = new Map<number, number>();
  for (const line of lines.slice(1)) {
    const c = line.split(',').map((x) => x.replace(/"/g, ''));
    const m = c[0].match(/(\d+)\/(\d+)\/(\d+) (\d+):/); if (!m) continue;
    map.set(nyDate(+m[3], +m[1], +m[2], +m[4]).getTime(), Number(c[i]));
  }
  return { map, issued: day };
}

export async function replayInputs(asOf: Date): Promise<{ rows: In[]; loadIssued: string | null }> {
  const from = new Date(Math.floor(asOf.getTime() / H) * H - 6 * 24 * H);
  const to = new Date(asOf.getTime() + 8 * 24 * H);
  const [wx, la, arch, lf] = await Promise.all([
    q(`SELECT ts, temp_f, feels_f, precip_in, snow_in, gust_mph FROM pb_weather_hourly WHERE ts >= $1 AND ts < $2 AND NOT forecast`, [from, asOf]),
    q(`SELECT date_trunc('hour', ts) ts, avg(mw) mw FROM pb_load WHERE zone='nyc' AND ts >= $1 AND ts < $2 GROUP BY 1`, [from, asOf]),
    archivedWeather(asOf, to),
    isolfIssued(nyDayKey(asOf)),
  ]);
  const past = new Map(wx.map((r) => [new Date(r.ts).getTime(), r]));
  const load = new Map(la.map((r) => [new Date(r.ts).getTime(), Number(r.mw)]));
  const archIdx = new Map(arch.time.map((t, i) => [Date.parse(t + 'Z'), i]));
  const rows: In[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += H) {
    const ts = new Date(t);
    if (t < asOf.getTime()) {
      const w = past.get(t);
      const a = load.get(t);
      rows.push({ ts, temp: w?.temp_f ?? null, feels: w?.feels_f ?? null, precip: w?.precip_in ?? null, snow: w?.snow_in ?? null, gust: w?.gust_mph ?? null, load: a ?? null, wxForecast: false, loadSrc: a != null ? 'actual' : 'none' });
      continue;
    }
    // The newest run that existed at the replay moment: N whole days before this hour.
    const lead = Math.min(7, Math.max(1, Math.ceil((t - asOf.getTime()) / (24 * H))));
    const i = archIdx.get(t);
    const v = (name: string) => (i == null ? null : (arch[`${name}_previous_day${lead}`]?.[i] ?? null));
    const f = lf?.map.get(t);
    rows.push({ ts, temp: v('temperature_2m'), feels: v('apparent_temperature'), precip: v('precipitation'), snow: v('snowfall'), gust: v('wind_gusts_10m'),
      load: f ?? null, wxForecast: true, loadSrc: f != null ? 'forecast' : 'none' });
  }
  while (rows.length && rows[rows.length - 1].temp == null) rows.pop();
  return { rows, loadIssued: lf?.issued ?? null };
}
