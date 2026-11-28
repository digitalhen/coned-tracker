// "Power outages in <place> right now": one page per borough / county, written to answer the question directly.
import { q } from '../../db.ts';
import { findDistrict } from '../../lib/districts.ts';
import { fmtDate, fmtDur, fmtTime, fmtWhen } from '../../lib/time.ts';
import { cached, FIN, live } from '../../stats/stats.ts';
import { fmtN, html, pct, plural } from '../html.ts';
import { layout } from '../layout.ts';
import { REPORT, crewWord } from './check.ts';
import { regionBounds } from './live.ts';
import { searchForm, shareBar } from './parts.ts';

export type RegionPage = { slug: string; name: string; utility: 'coned' | 'pseg'; live: string; where: string; layer: 'cb' | 'town'; supplier: string };
export const REGION_PAGES: RegionPage[] = [
  { slug: 'manhattan', name: 'Manhattan', utility: 'coned', live: 'Manhattan', where: `region='Manhattan'`, layer: 'cb', supplier: 'Con Edison supplies electricity to all of Manhattan, mostly through an underground network.' },
  { slug: 'brooklyn', name: 'Brooklyn', utility: 'coned', live: 'Brooklyn', where: `region='Brooklyn'`, layer: 'cb', supplier: 'Con Edison supplies electricity to Brooklyn. National Grid supplies gas there but publishes no outage map.' },
  { slug: 'queens', name: 'Queens', utility: 'coned', live: 'Queens', where: `region='Queens' AND utility='coned'`, layer: 'cb', supplier: 'Con Edison supplies electricity to Queens except the Rockaways and Broad Channel, which PSEG Long Island serves.' },
  { slug: 'bronx', name: 'the Bronx', utility: 'coned', live: 'Bronx', where: `region='Bronx'`, layer: 'cb', supplier: 'Con Edison supplies electricity to the Bronx.' },
  { slug: 'staten-island', name: 'Staten Island', utility: 'coned', live: 'Staten Island', where: `region='Staten Island'`, layer: 'cb', supplier: 'Con Edison supplies electricity to Staten Island. National Grid supplies gas there.' },
  { slug: 'westchester', name: 'Westchester', utility: 'coned', live: 'Westchester', where: `region='Westchester'`, layer: 'town', supplier: 'Con Edison supplies most of Westchester; parts of the north are served by NYSEG, which isn’t tracked here.' },
  { slug: 'rockaways', name: 'the Rockaways', utility: 'pseg', live: 'Rockaways', where: `region='Queens' AND utility='pseg'`, layer: 'cb', supplier: 'PSEG Long Island supplies electricity to the Rockaways and Broad Channel, not Con Edison.' },
  { slug: 'nassau', name: 'Nassau County', utility: 'pseg', live: 'Nassau', where: `region='Nassau'`, layer: 'town', supplier: 'PSEG Long Island supplies electricity to Nassau County.' },
  { slug: 'suffolk', name: 'Suffolk County', utility: 'pseg', live: 'Suffolk', where: `region='Suffolk'`, layer: 'town', supplier: 'PSEG Long Island supplies electricity to Suffolk County.' },
];
export const slugForRegion = (region: string) => REGION_PAGES.find((r) => r.live === region)?.slug;
const UNAME = { coned: 'Con Edison', pseg: 'PSEG Long Island' };

export async function regionSummary(R: RegionPage) {
  const L = await live();
  const reg = L.regions.find((r) => r.region === R.live);
  const open = L.outages.filter((o) => (R.utility === 'pseg' ? o.utility === 'pseg' : o.utility === 'coned') && (R.slug === 'rockaways' ? o.region === 'Queens' : o.region === R.live));
  const H = await cached(`regionhist:${R.slug}`, 30 * 60_000, async () => (await q(`SELECT count(*)::int n, min(first_seen) since,
      count(*) FILTER (WHERE first_seen > now() - interval '7 days')::int d7, count(*) FILTER (WHERE first_seen > now() - interval '30 days')::int d30,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)) FILTER (WHERE ended_at IS NOT NULL AND NOT censored) * 1000 med,
      avg((${FIN} <= etr_first)::int) FILTER (WHERE ended_at IS NOT NULL AND NOT censored AND etr_first IS NOT NULL) etr_met
    FROM pb_episodes WHERE ${R.where}`))[0]);
  return { at: L.at, out: reg?.out ?? open.reduce((s, o) => s + o.cust, 0), served: reg?.served ?? null, outages: reg?.outages ?? open.length, etr: reg?.etr ?? null,
    utility: UNAME[R.utility], open, ...H, med: H.med as number };
}

async function topAreas(R: RegionPage) {
  return cached(`regiontop:${R.slug}`, 60 * 60_000, async () => q(`SELECT ${R.layer} id, count(*)::int n FROM pb_episodes WHERE ${R.where} AND ${R.layer} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 6`));
}
async function bigDay(R: RegionPage) {
  return cached(`regionbig:${R.slug}`, 60 * 60_000, async () => (await q(`SELECT (first_seen AT TIME ZONE 'America/New_York')::date AS d, count(*)::int n, sum(cust_peak)::int cust
    FROM pb_episodes WHERE ${R.where} GROUP BY 1 ORDER BY 3 DESC LIMIT 1`))[0]);
}

export async function regionPage(slug: string): Promise<string | null> {
  const R = REGION_PAGES.find((x) => x.slug === slug);
  if (!R) return null;
  const [S, top, big] = await Promise.all([regionSummary(R), topAreas(R), bigDay(R)]);
  const name = R.name, Name = name[0].toUpperCase() + name.slice(1);
  const when = `${fmtTime(S.at)} on ${fmtDate(S.at, { weekday: 'long', month: 'long', day: 'numeric' })}`;
  const answer = S.out
    ? `Yes. As of ${when}, ${S.utility} reports ${plural(S.out, 'customer')} without power in ${name}, across ${plural(S.outages, 'outage')}.${S.etr ? ` Most should be back by ${fmtWhen(S.etr)}.` : ''}`
    : `No. As of ${when}, ${S.utility} reports no customers without power in ${name}.`;
  const groups = new Map<string, { n: number; cust: number }>();
  for (const o of S.open) {
    const key = (R.layer === 'cb' ? o.cb : o.town) ?? '';
    const g = groups.get(key) ?? { n: 0, cust: 0 }; g.n++; g.cust += o.cust; groups.set(key, g);
  }
  const report = REPORT[R.utility];
  const faq: [string, string][] = [
    [`Is there a power outage in ${name} right now?`, answer],
    [`How long do power outages in ${name} usually last?`, `Since ${fmtDate(S.since, { month: 'long', day: 'numeric', year: 'numeric' })}, the typical outage in ${name} was fixed in about ${fmtDur(S.med)}.${S.etr_met != null ? ` ${UNAME[R.utility]}’s first restoration estimate was met ${pct(S.etr_met)} of the time.` : ''}`],
    [`How do I report a power outage in ${name}?`, `Report it to ${report.name} online at ${report.url} or by phone at ${report.telLabel}. If anyone is in danger, or you see downed wires, call 911.`],
    [`Who supplies electricity in ${name}?`, R.supplier],
    ...(top.length ? [[`Which parts of ${name} lose power most often?`, `By number of outages since tracking began: ${top.slice(0, 3).map((t) => `${findDistrict(R.layer, t.id)?.name ?? t.id} (${fmtN(t.n)})`).join(', ')}.`] as [string, string]] : []),
  ];
  const bounds = regionBounds(R.live);
  const hero = html`<span class="kicker">Power outages · ${Name}</span>
    <h1 style="font-size:32px;margin-top:4px">Is there a power outage in ${name} right now?</h1>
    <p style="font-size:17px;color:var(--hdr-fg)"><strong>${answer}</strong></p>
    ${searchForm()}`;
  const body = html`<main data-autorefresh>
    <div class="grid split">
      <div class="col">
        <section class="card" style="padding:12px">
          <div class="map" style="height:380px" data-map="live" data-src="/api/live.json" data-utility="${R.utility}" ${bounds ? html`data-bounds="${bounds.join(',')}"` : ''}></div>
          <a class="small" href="/live?region=${encodeURIComponent(R.live)}" style="padding:4px">Open the full live map →</a>
        </section>
        <section class="card flush">
          <div class="head"><h2>Where it's out now</h2><span class="small muted">${plural(S.open.length, 'outage')} on the map</span></div>
          ${S.open.length ? html`<table class="tbl compact"><thead><tr><th>Neighborhood</th><th class="r">Outages</th><th class="r">Customers</th></tr></thead><tbody>
            ${[...groups].sort((a, b) => b[1].cust - a[1].cust).map(([id, g]) => { const d = id ? findDistrict(R.layer, id) : null; return html`<tr><td>${d ? html`<a href="/area/${R.layer}/${encodeURIComponent(d.id)}">${d.name}</a>` : 'Other'}</td><td class="r">${g.n}</td><td class="r num">${fmtN(g.cust)}</td></tr>`; })}
          </tbody></table>
          <table class="tbl compact" style="margin-top:10px"><thead><tr><th>Largest</th><th class="r">Out</th><th>Crew</th><th>Estimate</th></tr></thead><tbody>
            ${S.open.slice(0, 8).map((o: any) => html`<tr><td><a href="/outage/${o.id}">${(R.layer === 'cb' ? findDistrict('cb', o.cb ?? '')?.name : findDistrict('town', o.town ?? '')?.name) ?? Name}</a><br><span class="small muted">since ${o.censored ? 'before tracking' : fmtTime(o.first_seen)}</span></td><td class="r num">${fmtN(o.cust)}</td><td class="small">${crewWord(o.crew)}</td><td class="small">${o.etr ? fmtWhen(o.etr) : '–'}</td></tr>`)}
          </tbody></table>` : html`<p class="soft" style="padding:8px 0">No outages on ${S.utility}'s map in ${name} right now.</p>`}
        </section>
      </div>
      <div class="col">
        <section class="card">
          <h2>${Name} since ${fmtDate(S.since, { month: 'short', day: 'numeric' })}</h2>
          <div class="stats two">
            <div class="stat"><span class="lbl">Last 7 days</span><span class="num">${fmtN(S.d7)}</span><span class="d">outages</span></div>
            <div class="stat"><span class="lbl">Last 30 days</span><span class="num">${fmtN(S.d30)}</span><span class="d">outages</span></div>
            <div class="stat"><span class="lbl">Typical length</span><span class="num">${fmtDur(S.med)}</span><span class="d">until power is back</span></div>
            <div class="stat"><span class="lbl">Back by first estimate</span><span class="num">${S.etr_met != null ? pct(S.etr_met) : '–'}</span><span class="d">of outages with one</span></div>
          </div>
          ${big ? html`<p class="small muted">Worst day: <a href="/live?day=${big.d}">${fmtDate(new Date(big.d + 'T12:00:00Z'), { weekday: 'short', month: 'short', day: 'numeric' })}</a>, ${plural(big.n, 'outage')} affecting ${fmtN(big.cust)} customers.</p>` : ''}
        </section>
        ${top.length ? html`<section class="card flush"><h2 style="margin-bottom:4px">Most outages</h2>
          ${top.map((t) => html`<a class="row" href="/area/${R.layer}/${encodeURIComponent(t.id)}"><span class="t">${findDistrict(R.layer, t.id)?.name ?? t.id}</span><span class="num">${fmtN(t.n)}</span></a>`)}</section>` : ''}
        <section class="card">
          <h2>Questions</h2>
          ${faq.map(([qq, a]) => html`<details class="faq"><summary>${qq}</summary><p class="soft">${a}</p></details>`)}
        </section>
        <section class="card">${shareBar(`/outages/${R.slug}`, `Power outages in ${name} right now`)}</section>
        <a class="btn dark small" href="/watch">Email me about outages at my address</a>
      </div>
    </div>
    <nav class="toc" aria-label="Other areas">${REGION_PAGES.filter((x) => x.slug !== R.slug).map((x) => html`<a href="/outages/${x.slug}">${x.name[0].toUpperCase() + x.name.slice(1)}</a>`)}</nav>
  </main>`;
  return layout({
    title: `Power outage in ${Name}? ${S.out ? `${fmtN(S.out)} out now` : 'None right now'} · ${S.utility} live map · powerback`,
    description: `${answer} Live ${S.utility} outage map for ${name}, crew status, estimates and how long outages usually last.`,
    path: `/outages/${R.slug}`, updatedAt: S.at, hero, body, maps: true, scripts: ['/static/map.js'], image: `/og/outages/${R.slug}.png`,
    crumbs: [{ name: 'Power outages', path: '/live' }, { name: Name, path: `/outages/${R.slug}` }],
    jsonld: [{ '@type': 'FAQPage', mainEntity: faq.map(([qq, a]) => ({ '@type': 'Question', name: qq, acceptedAnswer: { '@type': 'Answer', text: a } })) }],
  });
}
