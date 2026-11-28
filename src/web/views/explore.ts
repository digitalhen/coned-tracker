import type { Request } from 'express';
import { live } from '../../stats/stats.ts';
import { GEOS } from '../../stats/explore.ts';
import { OUTCOMES, VARS } from '../../stats/model.ts';
import { html } from '../html.ts';
import { layout } from '../layout.ts';

export async function explorePage(req: Request): Promise<string> {
  const L = await live();
  const pick = (v: unknown, set: Record<string, unknown>, d: string) => (typeof v === 'string' && v in set ? v : d);
  const geo = pick(req.query.geo, Object.fromEntries(GEOS.map((g) => [g.key, 1])), 'tract');
  const x = pick(req.query.x, { ...VARS, ...OUTCOMES }, 'income');
  const y = pick(req.query.y, { ...OUTCOMES, ...VARS }, 'rate');
  const map = pick(req.query.map, { x: 1, y: 1 }, 'y');
  const region = typeof req.query.region === 'string' ? req.query.region.slice(0, 20) : 'all';
  const all = { ...VARS, ...OUTCOMES } as Record<string, { label: string }>;
  const opt = (sel: string) => html`<optgroup label="Neighborhood">${Object.entries(VARS).map(([k, v]) => html`<option value="${k}" ${k === sel ? 'selected' : ''}>${v.label}</option>`)}</optgroup>
    <optgroup label="Outages">${Object.entries(OUTCOMES).map(([k, v]) => html`<option value="${k}" ${k === sel ? 'selected' : ''}>${v.label}</option>`)}</optgroup>`;

  const hero = html`<span class="kicker">Data explorer</span><h1 style="font-size:30px;margin-top:4px">Compare outages with any neighborhood measure</h1>
    <p>Pick what to compare. Each dot is a census tract or district in Con Edison's area. Hover for details; the map shades the same numbers.</p>`;
  const body = html`<main id="explore" data-geo="${geo}" data-x="${x}" data-y="${y}" data-map="${map}" data-region="${region}">
    <section class="card ex-controls">
      <div class="ex-row">
        <label class="field"><span class="lbl">Places</span><select class="sel" data-k="geo">${GEOS.map((g) => html`<option value="${g.key}" ${g.key === geo ? 'selected' : ''}>${g.label}</option>`)}</select></label>
        <label class="field"><span class="lbl">Across (x)</span><select class="sel" data-k="x">${opt(x)}</select></label>
        <label class="field"><span class="lbl">Up (y)</span><select class="sel" data-k="y">${opt(y)}</select></label>
        <label class="field"><span class="lbl">Area</span><select class="sel" data-k="region">
          ${['all', 'Manhattan', 'Bronx', 'Brooklyn', 'Queens', 'Staten Island', 'Westchester'].map((r) => html`<option value="${r}" ${r === region ? 'selected' : ''}>${r === 'all' ? 'Everywhere' : r}</option>`)}</select></label>
      </div>
      <p class="small muted" data-desc></p>
    </section>
    <div class="grid split">
      <section class="card">
        <div class="head"><h2 data-title>${all[y].label} vs ${all[x].label.toLowerCase()}</h2><span class="small muted" data-stat></span></div>
        <div class="ex-scatter" data-scatter><p class="small muted">Loading…</p></div>
        <div class="legend" data-legend></div>
        <p class="small muted" data-note></p>
      </section>
      <div class="col">
        <section class="card" style="padding:12px">
          <div class="head" style="padding:0 4px"><span class="lbl">Map shows</span>
            <nav class="seg" aria-label="Map shows"><button type="button" data-mapk="y" aria-pressed="${map === 'y'}">Up (y)</button><button type="button" data-mapk="x" aria-pressed="${map === 'x'}">Across (x)</button></nav></div>
          <div class="map" style="height:360px" data-exmap></div>
          <div class="legend" data-maplegend style="padding:0 4px"></div>
        </section>
        <section class="card flush">
          <div class="head"><h2>Highest and lowest</h2><button class="btn line small" type="button" data-csv style="width:auto;height:34px">Download CSV</button></div>
          <div data-table></div>
        </section>
      </div>
    </div>
    <p class="small muted" style="padding:0 4px">Tracts: Census ACS 2019–2023; rates use housing units as a stand-in for customers. Districts average their tracts, weighted by homes (vote share by votes cast). Outage measures are Con Edison only, since ${'Feb 22, 2026'}. Correlation is Spearman's rank correlation. <a href="/insights">Read the findings</a> · <a href="/about#method">Method</a></p>
  </main>`;
  return layout({ title: 'Data explorer: outages vs income, housing, race and vote · powerback', description: 'Compare power outages with neighborhood income, housing, race and 2024 vote, tract by tract.',
    path: '/explore', updatedAt: L.at, hero, body, maps: true, scripts: ['/static/explore.js'], image: '/og/explore.png', canonical: '/explore' });
}
