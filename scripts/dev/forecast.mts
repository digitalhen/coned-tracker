// Dev: refresh the NYISO load forecast and print the outage forecast.
import { migrate } from '../../src/db.ts';
import { refreshLoadForecast, refreshWeatherHourly } from '../../src/ingest/layers.ts';
import { areaForecast, forecast } from '../../src/stats/forecast.ts';
await migrate();
if (process.argv.includes('--refresh')) { console.log('isolf', await refreshLoadForecast()); await refreshWeatherHourly(); }
const f = await forecast();
console.log('issued', f.issuedAt, 'load issued', f.loadIssued);
for (const d of f.days) {
  const base = d.hours.reduce((s, h) => s + h.normal, 0);
  console.log(d.day, Math.round(d.expected), `[${Math.round(d.lo)}-${Math.round(d.hi)}]`, 'obs', d.observed, 'base', Math.round(base), d.level, 'tmax', d.tmax, 'gust', d.gust, 'load', Math.round(d.peakLoad), d.loadSrc,
    d.drivers.map((x) => `${x.group} x${x.mult.toFixed(2)}`).join(', '));
}
const top = areaForecast(f.days[1] ?? f.days[0]).slice(0, 6);
console.log(top.map((a) => `${a.name} ${a.expected.toFixed(1)} (${a.ratio.toFixed(2)}x, ${Math.round(a.chance * 100)}%)`).join(' | '));
process.exit(0);
