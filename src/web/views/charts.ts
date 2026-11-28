import type { Request } from 'express';
import { fmtDate, fmtDur } from '../../lib/time.ts';
import { live } from '../../stats/stats.ts';
import { dailyDrivers, LAYER_KEYS, RANGES, warningImpact } from '../../stats/series.ts';
import { bars, hbars } from '../charts.ts';
import { fmtN, html } from '../html.ts';
import { layout } from '../layout.ts';
import { chartWidget, shareBar } from './parts.ts';

export async function chartsPage(req: Request): Promise<string> {
  const [L, impact, drv] = await Promise.all([live(), warningImpact(), dailyDrivers()]);
  const range = typeof req.query.range === 'string' && req.query.range in RANGES ? req.query.range : '1m';
  const layers = typeof req.query.layers === 'string' ? req.query.layers.split(',').filter((k) => (LAYER_KEYS as readonly string[]).includes(k)) : ['coned', 'temp', 'load_nyc'];
  const bands = req.query.bands !== '0';
  const top = impact.filter((w) => w.n >= 20).slice(0, 8);
  const hero = html`<span class="kicker">Charts</span><h1 style="font-size:30px;margin-top:4px">Outages, weather and the grid</h1>
    <p>Layer customers out with temperature, rain, snow, wind, New York's electricity demand and National Weather Service warnings. Pick a range, hover for values, drag to zoom.</p>`;
  const body = html`<main>
    <section class="card">${chartWidget({ range, layers: layers.length ? layers : ['coned'], full: true, bands })}</section>
    <div class="grid cols-2">
      <section class="card">
        <span class="lbl">Electricity demand</span>
        <p class="finding">Outages rise with the load on the grid.</p>
        ${bars(drv.bands.map((b) => ({ label: b.hi > 50000 ? `${b.lo / 1000}k+` : `${b.lo / 1000}–${b.hi / 1000}k`, n: b.med, title: `${b.days} days` })))}
        <p class="small muted">Typical Con Edison outages per day by that day's peak New York City demand (megawatts, NYISO zone J), over ${fmtN(drv.days)} days. Rank correlation with daily outages: ${drv.rhoLoad.toFixed(2)} for demand, ${drv.rhoTemp.toFixed(2)} for the day's high temperature. ${drv.maxDay ? `Peak demand was ${fmtN(drv.maxDay.mw)} MW on ${fmtDate(new Date(drv.maxDay.day + 'T12:00:00Z'))}, a day with ${fmtN(drv.maxDay.n)} outages.` : ''}</p>
      </section>
      <section class="card">
        <span class="lbl">Weather warnings</span>
        <p class="finding">Which warnings came with the most outages</p>
        ${hbars(top.map((w) => ({ label: w.name, sub: `${fmtDate(w.starts, { month: 'short', day: 'numeric' })} · ${fmtDur(w.hours * 3600_000 - 6 * 3600_000)}`, v: w.ratio, text: `${w.ratio.toFixed(1)}×` })))}
        <p class="small muted">Con Edison outages that started during each National Weather Service warning and the 6 hours after, compared with the usual pace for that much time. Warnings with at least 20 outages.</p>
      </section>
    </div>
    <section class="card soft-card">
      <h2>Sources</h2>
      <p class="small soft">Outages: Con Edison and PSEG Long Island outage maps, every update. Weather: Open-Meteo, hourly, Central Park. Electricity demand: NYISO real-time actual load, zones J (New York City) and K (Long Island); NYISO's November 1–17 archive is missing. Warnings: National Weather Service watches, warnings and advisories for NYC, Westchester, Nassau and Suffolk, from the Iowa Environmental Mesonet archive. Storm mode: when a utility switches its outage map out of normal mode.</p>
      ${shareBar('/charts', 'Power outages vs weather and grid demand in New York')}
    </section>
  </main>`;
  return layout({ title: 'Power outages vs weather, storms and grid demand in New York · powerback', description: 'Interactive chart of power outages in NYC and Long Island with temperature, rain, wind, NWS warnings and NYISO electricity demand.',
    path: '/charts', canonical: '/charts', updatedAt: L.at, hero, body, charts: true, image: '/og/charts.png' });
}
