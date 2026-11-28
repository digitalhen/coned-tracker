import { DISTRICTS, findDistrict, LAYERS, type LayerKey } from '../../lib/districts.ts';
import { streetNear } from '../../lib/geocode.ts';
import { fmtDate, fmtDur, fmtWhen } from '../../lib/time.ts';
import { districtCard, districtTable, live, totals } from '../../stats/stats.ts';
import { expectedByDistrict } from '../../stats/model.ts';
import { bars } from '../charts.ts';
import { fmtN, html, plural } from '../html.ts';
import { layout } from '../layout.ts';
import { shareBar } from './parts.ts';
import { config } from '../../config.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function cmp(v: number, base: number, unit: 'dur' | 'n'): { text: string; cls: string } {
  if (!Number.isFinite(v) || !Number.isFinite(base) || !base) return { text: '', cls: 'muted' };
  const r = v / base;
  const show = unit === 'dur' ? fmtDur(Math.abs(v - base)) : fmtN(Math.abs(v - base));
  if (r > 1.15) return { text: unit === 'dur' ? `▲ ${show} longer than the median area` : `▲ ${r.toFixed(1)}× the median area (${fmtN(base)})`, cls: 'warn' };
  if (r < 0.87) return { text: unit === 'dur' ? `▼ ${show} shorter than the median area` : `▼ ${r.toFixed(1)}× the median area (${fmtN(base)})`, cls: 'good' };
  return { text: 'About the same as the median area', cls: 'muted' };
}

export async function areaPage(layer: LayerKey, id: string): Promise<string | null> {
  const d = findDistrict(layer, id);
  if (!d) return null;
  const [C, L] = await Promise.all([districtCard(layer, id), live()]);
  const info = LAYERS.find((l) => l.key === layer)!;
  if (!C) {
    return layout({ title: `${d.label} · powerback`, path: `/area/${layer}/${id}`, updatedAt: L.at,
      hero: html`<a class="back" href="/areas">← All areas</a><h1 style="font-size:28px">${d.name}</h1><p>${d.label}. No outages recorded here yet.</p>`, body: html`<main></main>` });
  }
  const r = C.row;
  const lenCmp = cmp(r.med, C.medianBoard.med, 'dur');
  const longCmp = cmp(r.long6, C.medianBoard.long6, 'n');
  const spots = await Promise.all(C.spots.map(async (s) => ({ ...s, street: await streetNear(s.lat, s.lng).catch(() => null) })));
  const months = C.months.map((m: any, i: number) => ({ label: MONTHS[Number(m.m.slice(5)) - 1], n: m.n, muted: i === 0, title: m.m }));
  const verdict = (() => {
    const many = r.rank <= C.table / 3, few = r.rank > (2 * C.table) / 3;
    const long = lenCmp.cls === 'warn', short = lenCmp.cls === 'good';
    const count = many ? 'Outages here are more common than in most areas' : few ? 'Outages here are less common than in most areas' : 'Outages here are about average in number';
    const len = long ? 'and last longer than most.' : short ? 'and are fixed faster than most.' : 'and about average in length.';
    return `${count}, ${len}`;
  })();
  const bounds = [d.bbox[2], d.bbox[0], d.bbox[3], d.bbox[1]].join(',');
  const exp = (layer === 'cb' || layer === 'council' || layer === 'town' || layer === 'assembly') ? (await expectedByDistrict(layer)).get(id) : undefined;
  const ratio = exp && exp.expected >= 20 ? exp.actual / exp.expected : null;
  const kind = info.singular.toLowerCase();

  const hero = html`<a class="back" href="/areas?by=${layer}">← ${info.plural}</a><br>
    <span class="kicker">${d.label} · since ${fmtDate(C.medianBoard && (await totals()).since, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
    <h1 style="font-size:30px;margin-top:6px">${d.name}</h1>
    <p>${verdict}</p>`;

  const body = html`<main>
    <div class="grid split">
      <div class="grid">
        <section class="card">
          <div class="stats two">
            <div class="stat"><span class="lbl">Outages</span><span class="num" style="font-size:30px">${fmtN(r.n)}</span><span class="small muted">${ordinal(r.rank)} of ${C.table} ${info.plural.toLowerCase()}</span></div>
            <div class="stat"><span class="lbl">Days with one</span><span class="num" style="font-size:30px">${fmtN(r.days)}</span><span class="small muted">of ${fmtN(C.totalDays)} days tracked</span></div>
            <div class="stat"><span class="lbl">Typical length</span><span class="num" style="font-size:30px">${fmtDur(r.med)}</span><span class="small" style="font-weight:600;color:var(--${lenCmp.cls === 'warn' ? 'orange-fg' : lenCmp.cls === 'good' ? 'good-fg' : 'muted'})">${lenCmp.text}</span></div>
            <div class="stat"><span class="lbl">Lasted 6 h+</span><span class="num" style="font-size:30px">${fmtN(r.long6)}</span><span class="small" style="font-weight:600;color:var(--${longCmp.cls === 'warn' ? 'orange-fg' : longCmp.cls === 'good' ? 'good-fg' : 'muted'})">${longCmp.text}</span></div>
          </div>
          ${ratio != null ? html`<div class="notice" style="font-size:14px">${ratio >= 1.2 ? html`<strong>${ratio.toFixed(1)}× the outages expected</strong> for neighborhoods with this kind of housing` : ratio < 0.85 ? html`<strong>${ratio.toFixed(1)}× the outages expected</strong>: fewer than neighborhoods with this kind of housing` : html`About as many outages as expected for neighborhoods with this kind of housing (${ratio.toFixed(1)}×)`} (about ${fmtN(exp!.expected)} expected, Con Edison tracts only). <a href="/insights#expected">How</a></div>` : ''}
          <p class="small muted">${fmtN(r.cust_hours)} customer-hours without power in all. ${C.now.n ? html`<strong>${plural(C.now.n, 'outage')} open now</strong> (${plural(C.now.cust, 'customer')}). <a href="/live?lat=${((d.bbox[0] + d.bbox[1]) / 2).toFixed(4)}&lng=${((d.bbox[2] + d.bbox[3]) / 2).toFixed(4)}">See the live map</a>` : 'No outages open right now.'}</p>
        </section>
        <section class="card">
          <div class="head"><h2>Outages by month</h2><span class="small muted">${months[0]?.title?.endsWith('-02') ? 'Feb is from the 22nd' : 'First month is partial'}</span></div>
          ${bars(months)}
        </section>
        <section class="card flush">
          <h2 style="margin-bottom:4px">Biggest outages here</h2>
          ${C.biggest.map((b: any) => html`<a class="row" href="/outage/${b.id}"><span class="stack"><span class="t">${fmtWhen(b.first_seen)}</span><span class="s">${b.ended_at ? `Lasted about ${fmtDur(b.fin.getTime() - b.first_seen.getTime())}` : 'Still out'}${b.cause && b.cause !== 'Not Supplied' ? ` · ${b.cause}` : ''}</span></span>
            <span class="stack right"><span class="num" style="font-size:18px">${fmtN(b.cust_peak)}</span><span class="s">customers</span></span></a>`)}
        </section>
        <section class="card flush">
          <h2 style="margin-bottom:4px">Longest outages here</h2>
          ${C.longest.map((b: any) => html`<a class="row" href="/outage/${b.id}"><span class="stack"><span class="t">${fmtWhen(b.first_seen)}</span><span class="s">${plural(b.cust_peak, 'customer')}</span></span>
            <span class="stack right"><span class="num" style="font-size:18px">${fmtDur(b.fin.getTime() - b.first_seen.getTime())}</span></span></a>`)}
        </section>
      </div>
      <div class="grid">
        <section class="card" style="padding:12px">
          <div class="map" data-map="hot" data-src="/api/hotspots.json?layer=${layer}&id=${encodeURIComponent(id)}" data-bounds="${bounds}"></div>
          <span class="small muted" style="padding:0 4px">Blocks shaded by days with an outage. The dashed line is the ${kind} boundary.</span>
        </section>
        <section class="card flush">
          <h2 style="margin-bottom:4px">Blocks hit most often</h2>
          ${spots.map((s: any) => html`<a class="row" href="/check?lat=${s.lat.toFixed(5)}&lng=${s.lng.toFixed(5)}&label=${encodeURIComponent(s.street ?? 'Block')}"><span class="t">${s.street ?? 'Unnamed block'}</span><span class="stack right"><span class="num" style="font-size:17px">${s.days} days</span><span class="s">${plural(s.n, 'outage')}</span></span></a>`)}
        </section>
        ${C.split.rows.length ? html`<section class="card">
          <h2>${layer === 'cb' ? 'Who represents this area' : `Overlapping ${LAYERS.find((l) => l.key === C.split.layer)!.plural.toLowerCase()}`}</h2>
          <p class="small soft" style="font-size:13px">Share of this ${kind}'s outages by ${LAYERS.find((l) => l.key === C.split.layer)!.singular.toLowerCase()}:</p>
          ${(() => { const tot = C.split.rows.reduce((a: number, b: any) => a + b.n, 0); return C.split.rows.map((s: any) => html`<div style="display:grid;grid-template-columns:minmax(0,1.3fr) 1fr 44px;gap:10px;align-items:center">
            <a href="/area/${C.split.layer}/${s.id}" style="font-size:14px;font-weight:600">${s.name}</a><span class="meter blue"><i style="width:${(s.n / tot) * 100}%"></i></span><span class="small soft" style="text-align:right">${Math.round((s.n / tot) * 100)}%</span></div>`); })()}
        </section>` : ''}
        <section class="card">
          <h2>Use this data</h2>
          <p class="small soft" style="font-size:13px">Every outage links to its record, with each map update it appeared in, so reporters, council staff and the community board can check it.</p>
          <a class="btn line small" href="/area/${layer}/${encodeURIComponent(id)}.csv" download>Download CSV of every outage</a>
          ${shareBar(`/area/${layer}/${encodeURIComponent(id)}`, `${fmtN(r.n)} power outages in ${d.name} since tracking began`)}
        </section>
      </div>
    </div>
    <p class="small muted" style="padding:0 4px">Outages are utility map entries rebuilt into episodes and placed in ${kind} boundaries ${layer === 'town' ? 'from New York State civil boundaries' : "from Con Edison's own district layer"}. Counts are not per customer. <a href="/about#method">Method</a></p>
  </main>`;
  return layout({
    title: `Power outages in ${d.name} (${d.label}) · powerback`,
    description: `${fmtN(r.n)} power outages in ${d.label} since tracking began, typically lasting ${fmtDur(r.med)}. Ranked ${ordinal(r.rank)} of ${C.table}.`,
    path: `/area/${layer}/${id}`, updatedAt: L.at, hero, body, maps: true, scripts: ['/static/map.js'], image: `/og/area/${layer}/${encodeURIComponent(id)}.png`,
    crumbs: [{ name: 'Report cards', path: '/areas' }, { name: info.plural, path: `/areas?by=${layer}` }, { name: d.name, path: `/area/${layer}/${encodeURIComponent(id)}` }],
    jsonld: [{ '@type': 'Dataset', name: `Power outages in ${d.name} (${d.label})`, description: `Every power outage recorded in ${d.label}: start, end, customers, cause, crew times and estimates.`, url: `${config.siteUrl}/area/${layer}/${encodeURIComponent(id)}`, creator: { '@id': `${config.siteUrl}/#org` }, isAccessibleForFree: true, spatialCoverage: { '@type': 'Place', name: d.label, geo: { '@type': 'GeoShape', box: `${d.bbox[0]} ${d.bbox[2]} ${d.bbox[1]} ${d.bbox[3]}` } }, distribution: [{ '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${config.siteUrl}/area/${layer}/${encodeURIComponent(id)}.csv` }] }],
  });
}

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export async function areasIndex(by: LayerKey): Promise<string> {
  const [L, table] = await Promise.all([live(), districtTable(by)]);
  const info = LAYERS.find((l) => l.key === by)!;
  const seen = new Set(table.map((r) => r.id));
  const rest = DISTRICTS[by].filter((d) => !seen.has(d.id));
  const hero = html`<span class="kicker">Report cards</span><h1 style="font-size:30px;margin-top:4px">Outages by ${info.singular.toLowerCase()}</h1>
    <p>Pick an area to see how often it loses power, for how long, and its worst days.</p>`;
  const body = html`<main>
    <nav class="seg" aria-label="Area type" style="overflow-x:auto;max-width:100%">${LAYERS.map((l) => html`<a href="/areas?by=${l.key}" aria-current="${l.key === by}">${l.plural.replace(/ \(.*\)/, '')}</a>`)}</nav>
    <section class="card flush">
      ${table.map((r) => html`<a class="row" href="/area/${by}/${encodeURIComponent(r.id)}"><span class="stack"><span class="t">${r.name}</span><span class="s">${r.label}</span></span>
        <span class="stack right"><span class="num" style="font-size:17px">${fmtN(r.n)}</span><span class="s">outages · ${fmtDur(r.med)} typical</span></span></a>`)}
      ${rest.map((d) => html`<a class="row" href="/area/${by}/${encodeURIComponent(d.id)}"><span class="stack"><span class="t">${d.name}</span><span class="s">${d.label}</span></span><span class="s">No outages yet</span></a>`)}
    </section>
  </main>`;
  return layout({ title: `Power outages by ${info.singular.toLowerCase()} · powerback`, description: `Every ${info.singular.toLowerCase()} in New York City, Westchester and Long Island ranked by power outages, with report cards and CSVs.`, path: `/areas`, canonical: by === 'cb' ? '/areas' : `/areas?by=${by}`, image: '/og/page/areas.png', updatedAt: L.at, hero, body });
}
