import { biggestDays, headline, hourOfWeek, live, recentHours, usualByHourOfWeek } from '../../stats/stats.ts';
import { hoursChart } from '../charts.ts';
import { fmtDate, fmtDur, fmtTime, fmtWhen, nyParts } from '../../lib/time.ts';
import { fmtN, html, pct } from '../html.ts';
import { layout } from '../layout.ts';
import { searchForm } from './parts.ts';

const DAYPART = (h: number) => (h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night');
const DAYNAME: Record<string, string> = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

export async function homePage(): Promise<string> {
  const [L, H, days, usual, recent] = await Promise.all([live(), headline(), biggestDays(5), usualByHourOfWeek('coned'), recentHours('coned', 48)]);
  const coned = L.utilities.find((x) => x.utility === 'coned');
  const now = new Date();
  const u = usual[hourOfWeek(now)];
  const diff = (coned?.cust_out ?? 0) - u;
  const p = nyParts(now);
  const maxRate = Math.max(1, ...L.regions.map((r) => (r.served ? r.out / r.served : 0)));

  const hero = html`
    <h1>Is your power out?</h1>
    <p>Check your address against Con Edison's and PSEG Long Island's outage maps. See what the crew is doing and when it's likely to come back.</p>
    ${searchForm()}`;

  const body = html`<main data-autorefresh>
  <div class="grid cols-2">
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
      <div style="margin-top:6px"><div class="lbl" style="margin-bottom:6px">Con Edison · last 48 hours</div>${hoursChart(recent)}</div>
      <a href="/live" style="font-weight:600;font-size:14px">See them on the live map →</a>
    </section>

    <section class="card flush">
      <div class="head"><h2>By area</h2><span class="lbl">Out · per 10k customers</span></div>
      <div class="areas">
      ${L.regions.map((r) => {
        const rate = r.served ? r.out / r.served : 0;
        return html`<a href="/live?region=${encodeURIComponent(r.region)}">
          <span class="t" style="font-size:15px;font-weight:600">${r.region}</span>
          <span class="num n">${fmtN(r.out)}</span>
          <span class="meter" style="align-self:center"><i style="width:${Math.max(r.out ? 2 : 0, (rate / maxRate) * 100)}%"></i></span>
          <span class="small muted" style="text-align:right">${r.served ? (rate * 10000).toFixed(1) : '–'}</span>
          <span class="small muted" style="grid-column:1/-1">${r.out ? `${r.outages ? `${fmtN(r.outages)} outages · ` : ''}${r.etr ? `most back by ${fmtWhen(r.etr)}` : 'no estimate yet'}` : 'No outages'} · ${r.utility === 'pseg' ? 'PSEG Long Island' : 'Con Edison'}</span>
        </a>`;
      })}
      </div>
    </section>
  </div>

  <div class="grid cols-2">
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

    <section class="card flush">
      <h2 style="margin-bottom:4px">Biggest days this year</h2>
      ${days.map((d) => html`<a class="row" href="/live?day=${d.d}">
        <span class="stack"><span class="t">${fmtDate(new Date(d.d + 'T12:00:00Z'), { weekday: 'short', month: 'short', day: 'numeric' })}</span>
        <span class="s">${d.days > 1 ? `Part of a ${d.days}-day event · ` : ''}peak around ${fmtTime(d.peak_at)}</span></span>
        <span class="stack right"><span class="num" style="font-size:17px">${fmtN(d.peak)}</span><span class="s">peak out</span></span>
      </a>`)}
    </section>
  </div>

  <div class="grid cols-3">
    <a class="card" href="/hotspots" style="text-decoration:none;color:var(--ink)"><span class="lbl">Hotspots</span><h2>Where outages keep coming back</h2><p class="small soft">Blocks that lose power again and again, and how every neighborhood compares.</p></a>
    <a class="card" href="/watch" style="text-decoration:none;color:var(--ink)"><span class="lbl">Alerts</span><h2>Watch the places you care about</h2><p class="small soft">Home, a parent's apartment, the office. Get told when an outage starts, the crew moves, or power is back.</p></a>
    <a class="card" href="/areas" style="text-decoration:none;color:var(--ink)"><span class="lbl">Report cards</span><h2>Your community board, council district or town</h2><p class="small soft">Outage counts, lengths and the worst days, with a CSV of every outage.</p></a>
  </div>
</main>`;

  return layout({
    title: 'powerback · Is your power out? Live outages for NYC, Westchester and Long Island',
    description: `${fmtN(L.custOut)} customers are without power right now. Check your address, see crew status and when power is likely to be back.`,
    path: '/', updatedAt: L.at, stale: L.utilities.some((x) => x.stale), hero, body,
  });
}
