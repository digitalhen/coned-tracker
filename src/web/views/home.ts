import { biggestDays, headline, hourOfWeek, live, recentHours, usualByHourOfWeek } from '../../stats/stats.ts';
import { forecast } from '../../stats/forecast.ts';
import { forecastModule } from './forecast.ts';
import { fmtDate, fmtDur, fmtTime, fmtWhen, nyParts } from '../../lib/time.ts';
import { fmtN, html, pct } from '../html.ts';
import { layout } from '../layout.ts';
import { areaTable, chartWidget, searchForm, shareBar } from './parts.ts';
import { slugForRegion } from './region.ts';

const DAYPART = (h: number) => (h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night');
const DAYNAME: Record<string, string> = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

export async function homePage(): Promise<string> {
  const [L, H, days, usual, recent, W] = await Promise.all([live(), headline(), biggestDays(5), usualByHourOfWeek('coned'), recentHours('coned', 48), forecast().catch(() => null)]);
  const coned = L.utilities.find((x) => x.utility === 'coned');
  const now = new Date();
  const u = usual[hourOfWeek(now)];
  const diff = (coned?.cust_out ?? 0) - u;
  const p = nyParts(now);

  const hero = html`
    <div class="hero-text">
      <h1>Is your power out?</h1>
      <p>Check your address against Con Edison's and PSEG Long Island's outage maps. See what the crew is doing and when it's likely to come back.</p>
      ${searchForm()}
    </div>
    <a class="hero-map" href="/live" aria-label="Open the live outage map">
      <div class="map" data-map="live" data-src="/api/live.json" data-center="-73.6,40.78" data-zoom="8.3" data-bounds="-74.12,40.52,-72.75,41.05" data-bounds-mobile="-74.08,40.55,-73.70,40.92" data-static></div>
      <span class="hero-map-cap"><b>${fmtN(L.custOut)}</b> out now · ${fmtN(L.nOutages)} outages <span aria-hidden="true">→</span></span>
    </a>`;

  const body = html`<main data-autorefresh>
  <div class="grid cols-2">
   <div class="col">
    <section class="card">
      <div class="lbl">Right now · New York City, Westchester and Long Island</div>
      <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
        <span class="num" style="font-size:48px;line-height:1">${fmtN(L.custOut)}</span>
        <span class="soft">customers without power</span>
      </div>
      <div class="small muted">of ${fmtN(L.custServed)} served · ${fmtN(L.nOutages)} outages · ${L.utilities.map((x) => `${x.name} ${fmtN(x.cust_out)}`).join(' · ')}</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${u > 0 ? html`<span class="chip ${diff > u * 0.25 ? 'warn' : diff < -u * 0.25 ? 'good' : 'info'}">Con Edison ${diff >= 0 ? '▲ +' : '▼ '}${fmtN(diff)} vs a usual ${DAYNAME[p.wd]} ${DAYPART(p.h)}</span>` : ''}
        ${L.storm ? html`<span class="chip bad">Storm mode declared</span>` : html`<span class="chip info">Normal conditions, no storm declared</span>`}
      </div>
      <div style="margin-top:6px">${chartWidget({ title: 'Customers out', layers: ['coned', 'pseg', 'usual'] })}<a class="small" href="/charts">Add weather, storms and grid demand →</a></div>
      <a href="/live" style="font-weight:600;font-size:14px">See them on the live map →</a>
    </section>
    ${W && W.days.length ? html`<section class="card">
      <div class="head"><h2>Next 7 days</h2><a class="small" href="/forecast">Why and where →</a></div>
      ${forecastModule(W.days)}
      <p class="small muted">Blue bars are outages that started each hour. The orange line is what we expect from the weather and NYISO's demand forecast; grey is a normal day. Tap a day for the details.</p>
    </section>` : ''}
    <section class="card">
      <div>
        <div class="lbl">What ${fmtN(H.n)} past outages tell us</div>
        <p class="small muted" style="margin-top:6px">Rebuilt from every map update since ${fmtDate(H.since, { month: 'short', day: 'numeric', year: 'numeric' })}.</p>
      </div>
      <div class="stats">
        <div class="stat"><span class="num">${fmtDur(H.med)}</span><span class="d">typical time until power is back</span></div>
        <div class="stat"><span class="num">${pct(H.etr_met)}</span><span class="d">back by the utility's first estimate</span></div>
        <div class="stat"><span class="num">${fmtDur(H.arr_med)}</span><span class="d">typical fix once a crew is on site</span></div>
      </div>
      <p class="small muted">80% of outages are over within ${fmtDur(H.p80)}. <a href="/about#method">How we measure this</a></p>
    </section>
    <section class="card">
      <h2>Questions</h2>
      ${homeFaq(L, H).map(([q, a]) => html`<details class="faq"><summary>${q}</summary><p class="soft">${a}</p></details>`)}
    </section>
    <section class="card flush">
      <h2 style="margin-bottom:4px">Explore</h2>
      <a class="row" href="/insights"><span class="stack"><span class="t">Who loses power, and why</span><span class="s">Outages by income, housing, race and 2024 vote, and the heat effect</span></span><span aria-hidden="true">→</span></a>
      <a class="row" href="/explore"><span class="stack"><span class="t">Data explorer</span><span class="s">Compare outages with any neighborhood measure, tract by tract</span></span><span aria-hidden="true">→</span></a>
      <a class="row" href="/hotspots"><span class="stack"><span class="t">Hotspots</span><span class="s">Blocks that lose power again and again</span></span><span aria-hidden="true">→</span></a>
      <a class="row" href="/areas"><span class="stack"><span class="t">Report cards</span><span class="s">Your community board, council district or town, with CSV</span></span><span aria-hidden="true">→</span></a>
      <a class="row" href="/watch"><span class="stack"><span class="t">Alerts</span><span class="s">Get told when the power goes out at places you care about</span></span><span aria-hidden="true">→</span></a>
    </section>
   </div>
   <div class="col">
    <section class="card flush">
      <div class="head" style="margin-bottom:4px"><h2>By area</h2><a class="small" href="/live">Map →</a></div>
      ${areaTable(L.regions, 'all', (r) => (slugForRegion(r) ? `/outages/${slugForRegion(r)}` : `/live?region=${encodeURIComponent(r)}`))}
    </section>
    <section class="card flush">
      <h2 style="margin-bottom:4px">Biggest days this year</h2>
      <table class="tbl compact"><thead><tr><th>Day</th><th>Peak around</th><th class="r">Peak out</th></tr></thead><tbody>
      ${days.map((d) => html`<tr><td><a href="/live?day=${d.d}">${fmtDate(new Date(d.d + 'T12:00:00Z'), { weekday: 'short', month: 'short', day: 'numeric' })}</a>${d.days > 1 ? html` <span class="muted small">${d.days}-day event</span>` : ''}</td>
        <td class="muted">${fmtTime(d.peak_at)}</td><td class="r num">${fmtN(d.peak)}</td></tr>`)}
      </tbody></table>
    </section>

   </div>
  </div>

</main>`;

  return layout({
    title: 'powerback · Is your power out? Live outages for NYC, Westchester and Long Island',
    description: `${fmtN(L.custOut)} customers are without power right now. Check your address, see crew status and when power is likely to be back.`,
    path: '/', image: '/og/home.png', jsonld: [{ '@type': 'FAQPage', mainEntity: homeFaq(L, H).map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }], updatedAt: L.at, stale: L.utilities.some((x) => x.stale), hero, body, maps: true, charts: true, scripts: ['/static/map.js', '/static/fcchart.js'],
  });
}

function homeFaq(L: Awaited<ReturnType<typeof live>>, H: Awaited<ReturnType<typeof headline>>): [string, string][] {
  const t = `${fmtTime(L.at)} on ${fmtDate(L.at, { weekday: 'long', month: 'long', day: 'numeric' })}`;
  return [
    ['Is there a power outage in New York City right now?', `As of ${t}, ${L.utilities.map((u) => `${u.name} reports ${fmtN(u.cust_out)} customers without power`).join(' and ')}, across ${fmtN(L.nOutages)} outages. Check your own address above for the outage nearest you.`],
    ['How long do power outages in New York usually last?', `Across ${fmtN(H.n)} outages tracked since ${fmtDate(H.since, { month: 'long', day: 'numeric', year: 'numeric' })}, the typical outage was fixed in about ${fmtDur(H.med)}, and 80% within ${fmtDur(H.p80)}. Once a crew is on site, the typical fix takes about ${fmtDur(H.arr_med)}.`],
    ['How accurate are Con Edison\u2019s restoration estimates?', `Power was back by the utility\u2019s first estimate ${pct(H.etr_met)} of the time, across ${fmtN(H.n_etr)} outages that had one.`],
    ['How do I report a power outage?', 'Con Edison (New York City and Westchester): coned.com or 1-800-752-6633. PSEG Long Island (the Rockaways, Nassau and Suffolk): psegliny.com or 1-800-490-0075. If you see downed wires or anyone is in danger, call 911.'],
    ['Does powerback work for gas outages?', 'No. It covers electricity only. National Grid and Con Edison don\u2019t publish a gas outage map.'],
  ];
}
