// Daily weather for Central Park from Open-Meteo (history and a 7-day forecast), plus housekeeping that runs alongside it.
import { q } from '../db.ts';
import { tractAt } from '../lib/tracts.ts';
import { getJson } from './fetch.ts';

const P = 'latitude=40.78&longitude=-73.97&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_gusts_10m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York';

async function store(d: any, forecast: (day: string) => boolean) {
  const t = d.daily?.time ?? [];
  for (let i = 0; i < t.length; i++) {
    const v = [d.daily.temperature_2m_max[i], d.daily.temperature_2m_min[i], d.daily.precipitation_sum[i], d.daily.wind_gusts_10m_max[i]];
    if (v[0] == null) continue;
    await q(`INSERT INTO pb_weather (day, tmax_f, tmin_f, precip_in, gust_mph, forecast, updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())
      ON CONFLICT (day) DO UPDATE SET tmax_f=EXCLUDED.tmax_f, tmin_f=EXCLUDED.tmin_f, precip_in=EXCLUDED.precip_in, gust_mph=EXCLUDED.gust_mph, forecast=EXCLUDED.forecast, updated_at=now()
      WHERE pb_weather.forecast OR NOT EXCLUDED.forecast`, [t[i], ...v, forecast(t[i])]);
  }
}

export async function refreshWeather() {
  const first = (await q(`SELECT (min(first_seen) AT TIME ZONE 'America/New_York')::date d FROM pb_episodes`))[0]?.d ?? '2026-02-22';
  const have = (await q(`SELECT max(day) d FROM pb_weather WHERE NOT forecast`))[0]?.d;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  // The archive lags a few days; the forecast endpoint fills the recent past and the week ahead.
  const start = have && have > first ? have : first;
  const end = new Date(Date.parse(today) - 3 * 86_400_000).toISOString().slice(0, 10);
  if (start < end) await store(await getJson(`https://archive-api.open-meteo.com/v1/archive?${P}&start_date=${start}&end_date=${end}`), () => false);
  await store(await getJson(`https://api.open-meteo.com/v1/forecast?${P}&past_days=7&forecast_days=8`), (day) => day >= today);
}

/** Outages recorded by an older build (or before tracts existed) get their census tract here. */
export async function tagMissingTracts() {
  const rows = await q<{ id: number; lat: number; lng: number }>(`SELECT id, lat, lng FROM pb_episodes WHERE tract IS NULL AND first_seen > now() - interval '30 days' LIMIT 5000`);
  for (const r of rows) {
    const t = tractAt([r.lat, r.lng])?.id;
    if (t) await q('UPDATE pb_episodes SET tract=$1 WHERE id=$2', [t, r.id]);
  }
}

export function startWeather() {
  const run = () => Promise.all([refreshWeather(), tagMissingTracts()]).catch((e) => console.error('[weather]', (e as Error).message));
  run();
  setInterval(run, 3 * 3600_000);
}
