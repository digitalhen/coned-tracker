import type { Request } from 'express';
import { q } from '../../db.ts';
import { CELL_DEG } from '../../lib/geo.ts';
import { findDistrict, LAYERS, type LayerKey } from '../../lib/districts.ts';
import { streetNear } from '../../lib/geocode.ts';
import { fmtDate, fmtDur } from '../../lib/time.ts';
import { districtTable, FIN, hotspots, live, totals } from '../../stats/stats.ts';
import { fmtN, html, pct } from '../html.ts';
import { layout } from '../layout.ts';
import { shareBar } from './parts.ts';
import { config } from '../../config.ts';

export async function hotspotsJson(layer?: LayerKey, id?: string) {
  let cells: any[];
  let outline: string[] | null = null;
  if (layer && id) {
    const d = findDistrict(layer, id);
    outline = d?.encoded ?? null;
    cells = await q(`SELECT cell, count(*)::int n, count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date)::int days, max(first_seen) last,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)) FILTER (WHERE ended_at IS NOT NULL) * 1000 med
      FROM pb_episodes WHERE ${layer} = $1 GROUP BY cell`, [id]);
  } else {
    cells = await q(`SELECT cell, count(*)::int n, count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date)::int days, max(first_seen) last,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)) FILTER (WHERE ended_at IS NOT NULL) * 1000 med,
      mode() WITHIN GROUP (ORDER BY cb) cb, mode() WITHIN GROUP (ORDER BY town) town
      FROM pb_episodes GROUP BY cell HAVING count(*) >= 2`);
  }
  return {
    cell: CELL_DEG,
    outline,
    cells: cells.map((c) => {
      const [a, b] = c.cell.split(':').map(Number);
      const where = c.cb ? findDistrict('cb', c.cb)?.name : c.town ? findDistrict('town', c.town)?.name : undefined;
      return { lat: (a + 0.5) * CELL_DEG, lng: (b + 0.5) * CELL_DEG, n: c.n, days: c.days, medText: c.med ? fmtDur(c.med) : '–', lastText: fmtDate(c.last, { month: 'short', day: 'numeric' }), where };
    }),
  };
}

export async function namedHotspots(n = 10) {
  const top = (await hotspots(300)).slice(0, n);
  return Promise.all(top.map(async (h) => ({ ...h, street: await streetNear(h.center[0], h.center[1]).catch(() => null) })));
}

export async function concentration() {
  const r = await q(`WITH c AS (SELECT cell, count(*) n FROM pb_episodes GROUP BY cell), r AS (SELECT n, ntile(100) OVER (ORDER BY n DESC) p FROM c)
    SELECT sum(n) FILTER (WHERE p = 1)::float / sum(n) top1, sum(n) FILTER (WHERE p <= 10)::float / sum(n) top10 FROM r`);
  return r[0];
}

export async function hotspotsPage(req: Request): Promise<string> {
  const by = (LAYERS.find((l) => l.key === req.query.by)?.key ?? 'cb') as LayerKey;
  const [L, T, top, table, conc] = await Promise.all([live(), totals(), namedHotspots(10), districtTable(by), concentration()]);
  const lead = top[0];
  const maxN = Math.max(...table.map((r) => r.n));
  const layerInfo = LAYERS.find((l) => l.key === by)!;

  const hero = html`<span class="kicker">Hotspots · since ${fmtDate(T.since, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
    <h1 style="font-size:30px;margin-top:4px">Where outages keep coming back</h1>
    <p>${fmtN(T.n)} outages, mapped to blocks about 250 m across. The darker a block, the more days it lost power. The worst 1% of blocks had ${pct(conc.top1, 1)} of all outages.</p>`;

  const body = html`<main>
    <div class="grid split">
      <section class="card" style="padding:12px">
        <div class="map tall" data-map="hot" data-src="/api/hotspots.json" data-center="-73.88,40.74" data-zoom="9.8"></div>
        <div class="legend" style="padding:4px 4px 0"><span class="lbl">Days with an outage</span>
          ${[['--heat-1', '3–5'], ['--heat-2', '6–11'], ['--heat-3', '12–19'], ['--heat-4', '20–34'], ['--heat-5', '35+']].map(([c, l]) => html`<span><i class="sw" style="background:var(${c})"></i>${l}</span>`)}</div>
      </section>
      <div class="grid">
        ${lead ? html`<section class="card" style="border-left:4px solid var(--orange)">
          <span class="lbl">The most-hit block</span>
          <h2>${lead.street ?? 'An unnamed block'}: out on ${lead.days} different days</h2>
          <p class="small soft" style="font-size:14px">${fmtN(lead.n)} outages since ${fmtDate(T.since)}, typically lasting ${fmtDur(lead.med)}, most recently ${fmtDate(lead.last)}. ${lead.cb ? html`It's in <a href="/area/cb/${lead.cb}">${findDistrict('cb', lead.cb)?.label}</a>${lead.council ? html` and <a href="/area/council/${lead.council}">Council District ${lead.council}</a>` : ''}.` : ''}</p>
        </section>` : ''}
        <section class="card flush">
          <h2 style="margin-bottom:4px">Top 10 blocks</h2>
          ${top.map((h, i) => html`<a class="row" href="/check?lat=${h.center[0].toFixed(5)}&lng=${h.center[1].toFixed(5)}&label=${encodeURIComponent(h.street ?? 'Hotspot')}">
            <span class="stack"><span class="t">${i + 1}. ${h.street ?? 'Unnamed block'}</span><span class="s">${(h.cb ? findDistrict('cb', h.cb)?.name : h.town ? findDistrict('town', h.town)?.name : h.region) ?? ''}</span></span>
            <span class="stack right"><span class="num" style="font-size:17px">${h.days} days</span><span class="s">${fmtN(h.n)} outages · ${fmtDur(h.med)}</span></span></a>`)}
        </section>
      </div>
    </div>

    <section class="card">
      <div class="head">
        <h2>${layerInfo.plural}, ranked by outages</h2>
        <form method="get" action="/hotspots"><label class="small muted" for="by">Group by </label>
          <select class="sel" id="by" name="by" onchange="this.form.submit()">${LAYERS.map((l) => html`<option value="${l.key}" ${l.key === by ? 'selected' : ''}>${l.plural}</option>`)}</select>
          <noscript><button class="btn line small" type="submit">Go</button></noscript></form>
      </div>
      <div class="scroll-x"><table class="tbl"><thead><tr><th>#</th><th>Area</th><th class="r">Outages</th><th style="min-width:90px"></th><th class="r">Days</th><th class="r">Typical length</th><th class="r">6 h+</th><th class="r">Customer-hours</th></tr></thead><tbody>
        ${table.map((r) => html`<tr><td class="muted">${r.rank}</td><td><a href="/area/${by}/${r.id}">${r.name}</a>${by === 'cb' ? html`<br><span class="small muted">${r.label}</span>` : ''}</td>
          <td class="r num">${fmtN(r.n)}</td><td><span class="meter"><i style="width:${(r.n / maxN) * 100}%"></i></span></td><td class="r">${fmtN(r.days)}</td>
          <td class="r">${fmtDur(r.med)}</td><td class="r">${fmtN(r.long6)}</td><td class="r">${fmtN(r.cust_hours)}</td></tr>`)}
      </tbody></table></div>
      <p class="small muted">Counts are outages, not rates: an area with more customers will tend to have more. Customer-hours add up customers out × hours out. <a href="/about#method">Method</a></p>
    </section>

    <section class="card">${shareBar('/hotspots', 'Where the power keeps going out in New York')}</section>
    <section class="card">
      <h2>Who supplies power where</h2>
      <div class="grid cols-3" style="gap:16px">
        <div class="stack"><strong>Con Edison</strong><span class="small soft">Electricity for all five boroughs except the Rockaways, and most of Westchester. Included.</span></div>
        <div class="stack"><strong>PSEG Long Island</strong><span class="small soft">The Rockaways and Broad Channel, Nassau and Suffolk. Included, tracked since ${fmtDate(new Date((await q(`SELECT min(generated_at) t FROM pb_snapshots WHERE utility='pseg'`))[0]?.t ?? Date.now()))}.</span></div>
        <div class="stack"><strong>National Grid</strong><span class="small soft">Gas only in Brooklyn, Staten Island and most of Queens. It publishes no outage map, so gas isn't shown.</span></div>
      </div>
    </section>
  </main>`;

  return layout({
    title: 'Power outage hotspots in New York City, Westchester and Long Island · powerback',
    description: `The blocks and neighborhoods where the power goes out most often, from ${fmtN(T.n)} outages since ${fmtDate(T.since)}.`,
    path: '/hotspots', updatedAt: L.at, hero, body, maps: true, scripts: ['/static/map.js'], image: '/og/hotspots.png', canonical: by === 'cb' ? '/hotspots' : `/hotspots?by=${by}`,
    jsonld: [{ '@type': 'Dataset', name: 'Power outage hotspots in New York City, Westchester and Long Island', description: `Outages since ${fmtDate(T.since)} grouped into ~250 m blocks and ranked by days with an outage.`, url: `${config.siteUrl}/hotspots`, creator: { '@id': `${config.siteUrl}/#org` }, temporalCoverage: `${T.since.toISOString().slice(0, 10)}/..`, spatialCoverage: 'New York City, Westchester County and Long Island, NY', isAccessibleForFree: true, distribution: [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${config.siteUrl}/api/hotspots.json` }] }],
  });
}
