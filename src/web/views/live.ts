import type { Request } from 'express';
import { q } from '../../db.ts';
import { DISTRICTS, findDistrict } from '../../lib/districts.ts';
import { BOROUGHS } from '../../lib/names.ts';
import { fmtDate, fmtDur, fmtTime, fmtWhen } from '../../lib/time.ts';
import { FIN, live, recentHours, UTILITY_NAME } from '../../stats/stats.ts';
import { hoursChart } from '../charts.ts';
import { fmtN, html, plural } from '../html.ts';
import { layout } from '../layout.ts';
import { crewWord } from './check.ts';

export function regionBounds(region: string): number[] | null {
  let ds = [] as typeof DISTRICTS.cb;
  const bor = Object.entries(BOROUGHS).find(([, n]) => n === region)?.[0];
  if (bor) ds = DISTRICTS.cb.filter((d) => d.id[0] === bor);
  else if (region === 'Westchester') ds = DISTRICTS.wclegis;
  else if (region === 'Nassau' || region === 'Suffolk') ds = DISTRICTS.town.filter((d) => d.id.startsWith(region.toLowerCase()));
  else if (/rockaway/i.test(region)) ds = DISTRICTS.cb.filter((d) => d.id === '414');
  if (!ds.length) return null;
  const b = [180, 90, -180, -90];
  for (const d of ds) { b[0] = Math.min(b[0], d.bbox[2]); b[1] = Math.min(b[1], d.bbox[0]); b[2] = Math.max(b[2], d.bbox[3]); b[3] = Math.max(b[3], d.bbox[1]); }
  return b;
}

function whereOf(o: { cb: string | null; town: string | null; region: string }) {
  return (o.cb ? findDistrict('cb', o.cb)?.name : o.town ? findDistrict('town', o.town)?.name : null) ?? o.region;
}

export async function liveJson(day?: string) {
  if (day) {
    const rows = await q(`SELECT id, utility, lat, lng, area, cust_peak cust, crew, etr_first etr, first_seen, ${FIN} fin, cb, town, region FROM pb_episodes
      WHERE (first_seen AT TIME ZONE 'America/New_York')::date = $1::date ORDER BY cust_peak DESC LIMIT 5000`, [day]);
    return { outages: rows.map((o) => ({ id: o.id, utility: o.utility, lat: o.lat, lng: o.lng, area: o.area, cust: o.cust, crew: o.crew, etr: o.fin ? `back ${fmtWhen(o.fin)}` : null, since: fmtTime(o.first_seen), where: whereOf(o) })), clusters: [] };
  }
  const L = await live();
  return {
    at: L.at,
    outages: L.outages.map((o) => ({ id: o.id, utility: o.utility, lat: o.lat, lng: o.lng, area: o.area, cust: o.cust, crew: o.crew, etr: o.etr ? fmtWhen(o.etr) : null, since: o.censored ? 'before tracking' : fmtTime(o.first_seen), where: whereOf(o) })),
    clusters: L.clusters,
  };
}

export async function livePage(req: Request): Promise<string> {
  const util = ['coned', 'pseg'].includes(String(req.query.u)) ? String(req.query.u) : 'all';
  const region = typeof req.query.region === 'string' ? req.query.region : '';
  const day = typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day) ? req.query.day : '';
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  const [L, recent] = await Promise.all([live(), recentHours('coned', 48)]);
  const bounds = region ? regionBounds(region) : null;
  const center = Number.isFinite(lat) && Number.isFinite(lng) ? `${lng},${lat}` : '-73.85,40.78';
  const zoom = Number.isFinite(lat) ? 14 : 9.2;
  const outs = L.outages.filter((o) => util === 'all' || o.utility === util);
  const qs = (u: string) => `/live?u=${u}${region ? `&region=${encodeURIComponent(region)}` : ''}`;
  const dayRegions = day ? await q(`SELECT region, count(*)::int n, sum(cust_peak)::int cust FROM pb_episodes WHERE (first_seen AT TIME ZONE 'America/New_York')::date = $1::date GROUP BY 1 ORDER BY 2 DESC`, [day]) : [];
  const dayRows = day ? await q(`SELECT count(*)::int n, sum(cust_peak)::int cust, max(cust_peak)::int big FROM pb_episodes WHERE (first_seen AT TIME ZONE 'America/New_York')::date = $1::date`, [day]) : null;

  const hero = html`<div class="head" style="align-items:flex-end">
      <div><span class="kicker">${day ? 'Replay' : 'Live map'}</span><h1 style="font-size:30px;margin-top:4px">${day ? `Outages that started ${fmtDate(new Date(day + 'T12:00:00Z'), { weekday: 'long', month: 'long', day: 'numeric' })}` : `${fmtN(L.custOut)} customers out right now`}</h1>
      <p style="margin-top:6px">${day ? `${fmtN(dayRows![0].n)} outages, ${fmtN(dayRows![0].cust)} customers at their peaks.` : `${fmtN(L.nOutages)} outages · ${L.utilities.map((u) => `${u.name} updated ${fmtTime(u.generated_at)}`).join(' · ')}`}</p></div>
      ${day ? html`<a class="btn ghost" href="/live" style="width:auto">Back to live</a>` : html`<nav class="seg" aria-label="Utility">
        <a href="${qs('all')}" aria-current="${util === 'all'}">All</a><a href="${qs('coned')}" aria-current="${util === 'coned'}">Con Edison</a><a href="${qs('pseg')}" aria-current="${util === 'pseg'}">PSEG LI</a></nav>`}
    </div>`;

  const body = html`<main ${day ? '' : html`data-autorefresh`}>
    <div class="grid split">
      <section class="card" style="padding:12px">
        <div class="map tall" data-map="live" data-src="/api/live.json${day ? `?day=${day}` : ''}" data-utility="${util}" data-center="${center}" data-zoom="${zoom}" ${bounds ? html`data-bounds="${bounds.join(',')}"` : ''} ${Number.isFinite(lat) ? html`data-marker` : ''}></div>
        <div class="legend" style="padding:4px 4px 0"><span><i class="sw" style="background:var(--orange);border-radius:50%"></i>Waiting for a crew</span><span><i class="sw" style="background:var(--blue);border-radius:50%"></i>Crew on site</span><span><i class="sw" style="background:var(--orange);opacity:.3"></i>Area the utility drew</span><span>Circle size = customers out</span></div>
      </section>
      <div class="grid">
        ${L.storm ? html`<section class="card" style="border-color:var(--bad)"><span class="chip bad tag" style="align-self:flex-start">Storm mode</span><p>A utility has switched its map to storm mode. Estimates may be withheld and updates slower.</p></section>` : ''}
        ${day ? html`<section class="card flush">
          <div class="head"><h2>By area that day</h2><span class="lbl">Outages · customers</span></div>
          ${dayRegions.map((r) => html`<div class="row"><span class="t">${r.region}</span><span class="stack right"><span class="num" style="font-size:17px">${fmtN(r.n)}</span><span class="s">${fmtN(r.cust)} customers</span></span></div>`)}
        </section>` : html`<section class="card flush">
          <div class="head"><h2>By area</h2><span class="lbl">Out · outages</span></div>
          ${L.regions.filter((r) => util === 'all' || r.utility === util).map((r) => html`<a class="row" href="/live?region=${encodeURIComponent(r.region)}${util !== 'all' ? `&u=${util}` : ''}">
            <span class="stack"><span class="t">${r.region}</span><span class="s">${r.etr ? `most back by ${fmtWhen(r.etr)}` : r.out ? 'no estimate yet' : 'no outages'}</span></span>
            <span class="stack right"><span class="num" style="font-size:17px">${fmtN(r.out)}</span><span class="s">${fmtN(r.outages)}</span></span></a>`)}
        </section>`}
        <section class="card"><div class="head"><h2>Last 48 hours</h2><span class="lbl">Con Edison</span></div>${hoursChart(recent, { height: 150 })}</section>
      </div>
    </div>
    ${day ? '' : html`<section class="card">
      <div class="head"><h2>Largest outages now</h2><span class="small muted">${plural(outs.length, 'outage')} on the map</span></div>
      <div class="scroll-x"><table class="tbl"><thead><tr><th>Where</th><th class="r">Out</th><th>Since</th><th>Crew</th><th>Estimate</th><th>Utility</th></tr></thead><tbody>
      ${outs.slice(0, 15).map((o) => html`<tr><td><a href="/outage/${o.id}">${whereOf(o)}</a></td><td class="r num">${fmtN(o.cust)}</td>
        <td>${o.censored ? 'Before tracking' : html`${fmtTime(o.first_seen)} <span class="muted small">(${fmtDur(Date.now() - o.first_seen.getTime())})</span>`}</td>
        <td>${crewWord(o.crew)}</td><td>${o.etr ? fmtWhen(o.etr) : '–'}</td><td class="small muted">${UTILITY_NAME[o.utility]}</td></tr>`)}
      </tbody></table></div>
    </section>`}
  </main>`;
  return layout({
    title: day ? `Outages on ${day} · powerback` : `Live outage map: ${fmtN(L.custOut)} customers out · powerback`,
    description: 'Live map of power outages across New York City, Westchester and Long Island, from Con Edison and PSEG Long Island.',
    path: '/live', updatedAt: L.at, stale: L.utilities.some((u) => u.stale), hero, body, maps: true, scripts: ['/static/map.js'],
  });
}
